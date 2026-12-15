-- =============================================================================
-- Tutarlı veritabanı yedeği için tek snapshot'lı dışa aktarım RPC'si
--
-- `STABLE` + tek `SELECT`: PostgreSQL, STABLE fonksiyon içindeki tüm okumaları
-- çağıran sorgunun başlangıç snapshot'ı ile çalıştırır. Böylece beş tablo aynı
-- veritabanı anından okunur; offset tabanlı çoklu HTTP sorgularında oluşan
-- satır atlama/çoğaltma ve tablolar arası zaman tutarsızlığı ortadan kalkar.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.export_backup_data(
  p_yil integer DEFAULT NULL,
  p_include_history boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT jsonb_build_object(
    'sezon',
    COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(s) ORDER BY s.yil)
        FROM public.sezon AS s
        WHERE p_yil IS NULL OR s.yil = p_yil
      ),
      '[]'::jsonb
    ),
    'kurbanlik_hesap',
    COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(c) ORDER BY c.yil, c.number, c.random_id)
        FROM public."kurbanlık_hesap" AS c
        WHERE p_yil IS NULL OR c.yil = p_yil
      ),
      '[]'::jsonb
    ),
    'buyukbas_hayvan',
    COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(h) ORDER BY h.yil, h.number)
        FROM public.buyukbas_hayvan AS h
        WHERE p_yil IS NULL OR h.yil = p_yil
      ),
      '[]'::jsonb
    ),
    'buyukbas_hissedar',
    COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(hs) ORDER BY hs.yil, hs.hayvan_number, hs.id)
        FROM public.buyukbas_hissedar AS hs
        WHERE p_yil IS NULL OR hs.yil = p_yil
      ),
      '[]'::jsonb
    ),
    'kurbanlik_hesap_history',
    CASE
      WHEN p_include_history THEN COALESCE(
        (
          SELECT jsonb_agg(to_jsonb(entry) ORDER BY entry.recorded_at, entry.id)
          FROM public.kurbanlik_hesap_history AS entry
          WHERE p_yil IS NULL OR entry.yil = p_yil
        ),
        '[]'::jsonb
      )
      ELSE '[]'::jsonb
    END
  );
$function$;

COMMENT ON FUNCTION public.export_backup_data(integer, boolean) IS
  'Yedekleme için tüm tabloları tek PostgreSQL snapshot''ından JSONB olarak döndürür. Yalnızca service_role çağırabilir.';

-- Fonksiyon hassas veri döndürdüğü için varsayılan PUBLIC execute yetkisini kaldır.
REVOKE ALL ON FUNCTION public.export_backup_data(integer, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.export_backup_data(integer, boolean) FROM anon;
REVOKE ALL ON FUNCTION public.export_backup_data(integer, boolean) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.export_backup_data(integer, boolean) TO service_role;
