-- Migration 030: close access gaps found in the 2026-12 security review
--
-- What this does
-- --------------
-- 1. Photos: only the person who uploaded a photo can replace, delete or list
--    it, and uploads must go in a folder the uploader may use. The bucket
--    rules made in the dashboard let any signed-in user change any file. These
--    policies are RESTRICTIVE: they narrow whatever rules already exist, so
--    this file does not need to know the dashboard rules' names. Photo links
--    keep working, because public buckets serve them without these rules.
-- 2. Comments follow their recipe: if you can't see the recipe, you can't read
--    its comments or add one. You can always see, and so delete, your own.
-- 3. Admins see private recipes and reports, and change reports, only after
--    entering their 6-digit code (aal2). Migration 027 did this for deletes.
-- 4. A profile can't be created with is_admin switched on.
-- 5. A new report always starts open and unresolved, so the 10-report cap
--    can't be dodged and nobody can be named as its resolver.
-- 6. Sign-up no longer fails when the username is taken: it gets a suffix.
--
-- Needs migrations 027 and 029. No app change needed.
-- Run in Supabase Dashboard -> SQL Editor. Idempotent, and all or nothing.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.is_aal2()') IS NULL OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'recipes' AND column_name = 'published_at'
  ) THEN
    RAISE EXCEPTION 'Run migrations 027 and 029 before 030. Nothing was changed.';
  END IF;
END
$$;

-- 1. Photos -------------------------------------------------------------------
-- May the caller put a file at this path?
--   recipe-images/<user id>/...     your own folder
--   recipe-steps/<recipe id>/...    a recipe you wrote
--   comment-photos/<recipe id>/...  a recipe you can see
-- Not SECURITY DEFINER: the recipes policies decide what "can see" means.
CREATE OR REPLACE FUNCTION public.can_upload_photo(bucket TEXT, path TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  folder TEXT := split_part(path, '/', 1);
BEGIN
  IF folder !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN FALSE;
  END IF;
  RETURN CASE bucket
    WHEN 'recipe-images' THEN folder::uuid = auth.uid()
    WHEN 'recipe-steps' THEN EXISTS (
      SELECT 1 FROM public.recipes r WHERE r.id = folder::uuid AND r.author_id = auth.uid())
    WHEN 'comment-photos' THEN EXISTS (
      SELECT 1 FROM public.recipes r WHERE r.id = folder::uuid)
    ELSE FALSE
  END;
END;
$$;

-- What the app may do. Also makes a fresh project work without dashboard rules.
DROP POLICY IF EXISTS "Cookbook photos: owner access" ON storage.objects;
CREATE POLICY "Cookbook photos: owner access" ON storage.objects
  FOR ALL TO authenticated
  USING (
    bucket_id IN ('recipe-images', 'recipe-steps', 'comment-photos')
    AND owner_id = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id IN ('recipe-images', 'recipe-steps', 'comment-photos')
    AND owner_id = (SELECT auth.uid())::text
    AND public.can_upload_photo(bucket_id, name)
  );

-- The limit no other rule can loosen. Other buckets are unaffected.
DROP POLICY IF EXISTS "Cookbook photos: owner only" ON storage.objects;
CREATE POLICY "Cookbook photos: owner only" ON storage.objects
  AS RESTRICTIVE FOR ALL TO public
  USING (
    bucket_id NOT IN ('recipe-images', 'recipe-steps', 'comment-photos')
    OR owner_id = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id NOT IN ('recipe-images', 'recipe-steps', 'comment-photos')
    OR (owner_id = (SELECT auth.uid())::text AND public.can_upload_photo(bucket_id, name))
  );

-- 2. Comments follow their recipe ---------------------------------------------
-- The subqueries run under the caller's own recipes policies.
DROP POLICY IF EXISTS "Comments are viewable by everyone" ON public.comments;
DROP POLICY IF EXISTS "Comments are viewable if recipe is viewable" ON public.comments;
CREATE POLICY "Comments are viewable if recipe is viewable" ON public.comments
  FOR SELECT USING (
    auth.uid() = user_id
    OR EXISTS (SELECT 1 FROM public.recipes r WHERE r.id = comments.recipe_id)
  );

DROP POLICY IF EXISTS "Authenticated users can comment" ON public.comments;
CREATE POLICY "Authenticated users can comment" ON public.comments
  FOR INSERT WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (SELECT 1 FROM public.recipes r WHERE r.id = comments.recipe_id)
  );

-- 3. Admin reads and report changes need the 6-digit code ---------------------
-- Migration 029's and 017's rules, plus is_aal2(). Drafts stay hidden.
DROP POLICY IF EXISTS "Admins can view all recipes" ON public.recipes;
CREATE POLICY "Admins can view all recipes" ON public.recipes
  FOR SELECT USING (public.is_admin() AND public.is_aal2() AND published_at IS NOT NULL);

DROP POLICY IF EXISTS "Admins can view all ingredients" ON public.ingredients;
CREATE POLICY "Admins can view all ingredients" ON public.ingredients
  FOR SELECT USING (public.is_admin() AND public.is_aal2() AND EXISTS (
    SELECT 1 FROM public.recipes r
    WHERE r.id = ingredients.recipe_id AND r.published_at IS NOT NULL
  ));

DROP POLICY IF EXISTS "Admins can view all steps" ON public.steps;
CREATE POLICY "Admins can view all steps" ON public.steps
  FOR SELECT USING (public.is_admin() AND public.is_aal2() AND EXISTS (
    SELECT 1 FROM public.recipes r
    WHERE r.id = steps.recipe_id AND r.published_at IS NOT NULL
  ));

DROP POLICY IF EXISTS "Admins can view all reports" ON public.reports;
CREATE POLICY "Admins can view all reports" ON public.reports
  FOR SELECT USING (public.is_admin() AND public.is_aal2());

DROP POLICY IF EXISTS "Admins can update any report" ON public.reports;
CREATE POLICY "Admins can update any report" ON public.reports
  FOR UPDATE USING (public.is_admin() AND public.is_aal2())
  WITH CHECK (public.is_admin() AND public.is_aal2());

-- 4. No profile starts as admin -----------------------------------------------
-- Migration 010's trigger covered updates only. Its bypass setting goes too:
-- only bootstrap_admin() used it, and migration 027 removed that.
CREATE OR REPLACE FUNCTION public.prevent_self_admin_grant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- No signed-in user: the SQL Editor or the sign-up trigger.
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.is_admin := FALSE;
  ELSE
    NEW.is_admin := OLD.is_admin;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_prevent_self_admin_grant ON public.profiles;
CREATE TRIGGER profiles_prevent_self_admin_grant
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_self_admin_grant();

-- 5. New reports start open ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.reset_new_report()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.status := 'open';
  NEW.created_at := now();
  NEW.resolved_at := NULL;
  NEW.resolved_by := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reports_reset_new ON public.reports;
CREATE TRIGGER reports_reset_new
  BEFORE INSERT ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.reset_new_report();

-- 6. A taken username no longer blocks sign-up --------------------------------
-- Migration 013's rules for picking a name, plus a fallback when it's taken.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  meta JSONB := new.raw_user_meta_data;
  wanted TEXT := COALESCE(
    NULLIF(TRIM(meta->>'username'), ''),
    NULLIF(TRIM(meta->>'user_name'), ''),
    NULLIF(TRIM(SPLIT_PART(meta->>'email', '@', 1)), ''),
    SUBSTRING(new.id::text, 1, 8)
  );
  full_name TEXT := NULLIF(TRIM(meta->>'full_name'), '');
  avatar TEXT := COALESCE(
    NULLIF(TRIM(meta->>'avatar_url'), ''),
    NULLIF(TRIM(meta->>'picture'), '')
  );
BEGIN
  BEGIN
    INSERT INTO public.profiles (id, username, full_name, avatar_url)
    VALUES (new.id, wanted, full_name, avatar);
  EXCEPTION WHEN unique_violation THEN
    -- Part of the account's random id, so nobody can take it in advance.
    INSERT INTO public.profiles (id, username, full_name, avatar_url)
    VALUES (new.id, wanted || '-' || SUBSTRING(new.id::text, 1, 8), full_name, avatar);
  END;
  RETURN new;
END;
$$;

COMMIT;
