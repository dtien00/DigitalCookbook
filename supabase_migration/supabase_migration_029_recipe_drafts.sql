-- Migration 029: recipe drafts (Stage 23b)
--
-- A draft is an ordinary `recipes` row whose `published_at` is NULL. Only its
-- author can see it, whatever `is_public` says, so "draft" (is it finished?)
-- stays separate from "private" (who sees it once it is). Because a draft is a
-- real row, the save pipeline, /recipe/:id/edit, RecipeDetail and CookingMode
-- all work on it unchanged, which is what lets an author test-cook a draft
-- before publishing it. See refs/DATABASE_DECISIONS.md, "Recipe drafts".
--
-- What this does
-- --------------
-- 1. Adds recipes.published_at TIMESTAMPTZ DEFAULT now(); NULL means draft.
--    On the first run only, every existing recipe is backfilled from
--    created_at, so the home grid (which now sorts by published_at) keeps its
--    order. A second run skips the backfill: it would re-date drafts that have
--    been published since.
-- 2. A BEFORE trigger owns the timestamp. A recipe published on insert, or a
--    draft published by an update, gets the server's now(), not whatever the
--    client sent: a far-future date would otherwise pin a recipe to the top of
--    the grid. Once a recipe is published its published_at never changes.
--    There is no unpublish, by design (ROADMAP Stage 23, "Cut").
-- 3. SELECT policies on recipes, ingredients and steps. Everyone sees
--    published public recipes, authors see all of their own (drafts
--    included), and admins see every published recipe but no drafts. A draft
--    is visible to its author and nobody else.
-- 4. Follower notifications move from "on insert" to "when a public recipe is
--    first published". That's still the insert for a recipe saved straight
--    away, and now also the update that publishes a draft: the separate
--    publish action the "No UPDATE trigger" note in DATABASE_DECISIONS
--    anticipated. Making a published private recipe public still notifies
--    nobody.
-- 5. Drops and recreates recipes_with_counts: its `r.*` was expanded when the
--    view was created, so it can't see the new column, and CREATE OR REPLACE
--    can't add a column in the middle (same reason as migration 026).
--
-- Deploy ordering
-- ---------------
-- Apply this BEFORE the Stage 23b client deploys. The new client filters and
-- sorts on published_at, so against an unmigrated database the home grid
-- would fail to load. The current client keeps working once it's applied:
-- every existing recipe is published, and the current client never creates a
-- draft. Preview, local dev and production share one database, so that
-- includes testing the 23b preview.
--
-- ============================================================
-- Run in Supabase Dashboard → SQL Editor. Idempotent: a second run changes
-- nothing.

BEGIN;

-- 1. The column, and a backfill on the first run only -----------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'recipes' AND column_name = 'published_at'
  ) THEN
    ALTER TABLE public.recipes ADD COLUMN published_at TIMESTAMPTZ DEFAULT now();
    -- COALESCE: a row with no created_at must not turn into a hidden draft.
    UPDATE public.recipes SET published_at = COALESCE(created_at, now());
  END IF;
END
$$;

COMMENT ON COLUMN public.recipes.published_at IS
  'When the recipe was published. NULL = draft, visible to its author only. Set by the server (stamp_recipe_published_at) and never changed once set. See migration 029.';

-- 2. The server owns the publish time ---------------------------------------
-- Created after the backfill above, which it would otherwise block.
CREATE OR REPLACE FUNCTION public.stamp_recipe_published_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.published_at IS NOT NULL THEN
      NEW.published_at := now();
    END IF;
  ELSIF OLD.published_at IS NOT NULL THEN
    -- Published is final: no unpublishing, no re-dating.
    NEW.published_at := OLD.published_at;
  ELSIF NEW.published_at IS NOT NULL THEN
    NEW.published_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS recipes_stamp_published_at ON public.recipes;
CREATE TRIGGER recipes_stamp_published_at
  BEFORE INSERT OR UPDATE OF published_at ON public.recipes
  FOR EACH ROW EXECUTE FUNCTION public.stamp_recipe_published_at();

-- 3. Drafts are visible to their author only ----------------------------------
-- Same policy names as migrations 001 and 009, so later migrations can keep
-- dropping them by name.
DROP POLICY IF EXISTS "Public recipes are viewable by everyone" ON public.recipes;
CREATE POLICY "Public recipes are viewable by everyone" ON public.recipes
  FOR SELECT USING ((is_public AND published_at IS NOT NULL) OR auth.uid() = author_id);

DROP POLICY IF EXISTS "Admins can view all recipes" ON public.recipes;
CREATE POLICY "Admins can view all recipes" ON public.recipes
  FOR SELECT USING (public.is_admin() AND published_at IS NOT NULL);

DROP POLICY IF EXISTS "Ingredients are viewable if recipe is viewable" ON public.ingredients;
CREATE POLICY "Ingredients are viewable if recipe is viewable" ON public.ingredients
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.recipes r
    WHERE r.id = ingredients.recipe_id
      AND ((r.is_public AND r.published_at IS NOT NULL) OR auth.uid() = r.author_id)
  ));

DROP POLICY IF EXISTS "Steps are viewable if recipe is viewable" ON public.steps;
CREATE POLICY "Steps are viewable if recipe is viewable" ON public.steps
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.recipes r
    WHERE r.id = steps.recipe_id
      AND ((r.is_public AND r.published_at IS NOT NULL) OR auth.uid() = r.author_id)
  ));

DROP POLICY IF EXISTS "Admins can view all ingredients" ON public.ingredients;
CREATE POLICY "Admins can view all ingredients" ON public.ingredients
  FOR SELECT USING (public.is_admin() AND EXISTS (
    SELECT 1 FROM public.recipes r
    WHERE r.id = ingredients.recipe_id AND r.published_at IS NOT NULL
  ));

DROP POLICY IF EXISTS "Admins can view all steps" ON public.steps;
CREATE POLICY "Admins can view all steps" ON public.steps
  FOR SELECT USING (public.is_admin() AND EXISTS (
    SELECT 1 FROM public.recipes r
    WHERE r.id = steps.recipe_id AND r.published_at IS NOT NULL
  ));

-- 4. Notify followers when a public recipe is first published ---------------
-- Migration 012's body, plus the draft guard. Its AFTER INSERT trigger stays
-- as it is; the new AFTER UPDATE trigger below covers publishing a draft. The
-- UPDATE case checks OLD as well as NEW, so only the NULL → set transition
-- notifies, however often an update mentions published_at.
CREATE OR REPLACE FUNCTION public.notify_followers_on_new_recipe()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.is_public IS NOT TRUE OR NEW.published_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.published_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  BEGIN
    INSERT INTO public.notifications (user_id, kind, actor_id, recipe_id)
    SELECT f.follower_id, 'new_recipe', NEW.author_id, NEW.id
    FROM public.follows f
    WHERE f.following_id = NEW.author_id
      AND f.notify_on_new_recipe = TRUE;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notify_followers_on_new_recipe failed for recipe %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS recipes_notify_followers_on_publish ON public.recipes;
CREATE TRIGGER recipes_notify_followers_on_publish
  AFTER UPDATE OF published_at ON public.recipes
  FOR EACH ROW EXECUTE FUNCTION public.notify_followers_on_new_recipe();

-- 5. Rebuild recipes_with_counts so it carries published_at -------------------
-- Exactly migration 026's definition. security_invoker keeps the recipes
-- policies above in force for every read through the view.
DROP VIEW IF EXISTS public.recipes_with_counts;

CREATE VIEW public.recipes_with_counts
WITH (security_invoker = true) AS
SELECT
  r.*,
  COALESCE(l.like_count, 0)::bigint AS like_count
FROM public.recipes r
LEFT JOIN (
  SELECT recipe_id, COUNT(*) AS like_count
  FROM public.likes
  GROUP BY recipe_id
) l ON l.recipe_id = r.id;

GRANT SELECT ON public.recipes_with_counts TO anon, authenticated;

COMMIT;
