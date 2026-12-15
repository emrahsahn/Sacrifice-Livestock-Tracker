import type { SupabaseClient } from "@supabase/supabase-js";
import * as XLSX from "xlsx";
import type {
  BuyukbasHayvan,
  BuyukbasHissedar,
  Customer,
  HistoryEntry,
  Sezon,
} from "@/lib/types";
import { compareHayvanNumarasi, formatPhoneDisplay } from "@/lib/utils";

export type BackupScope = "all" | number;
export type BackupFormat = "sql" | "json" | "xlsx";

export const BACKUP_VERSION = "1.0" as const;
export const BACKUP_RPC_NAME = "export_backup_data" as const;

export interface BackupCounts {
  sezon: number;
  kurbanlik_hesap: number;
  buyukbas_hayvan: number;
  buyukbas_hissedar: number;
  kurbanlik_hesap_history: number;
}

export interface BackupVerification {
  total_kucukbas_agreed: number;
  total_buyukbas_hayvan_fiyati: number;
}

export interface DatabaseBackupPayload {
  metadata: {
    version: typeof BACKUP_VERSION;
    exported_at: string;
    scope: BackupScope;
    include_history: boolean;
    counts: BackupCounts;
    verification: BackupVerification;
  };
  tables: {
    sezon: Sezon[];
    kurbanlik_hesap: Customer[];
    buyukbas_hayvan: BuyukbasHayvan[];
    buyukbas_hissedar: BuyukbasHissedar[];
    kurbanlik_hesap_history: HistoryEntry[];
  };
}

type BackupTableName = keyof DatabaseBackupPayload["tables"];

/**
 * SQL geri yüklemesinde kullanılan ve yedekte mutlaka bulunması gereken kolonlar.
 * RPC yanıtı beklenen şemayla uyuşmazsa eksik veri üretmek yerine işlem durdurulur.
 */
const REQUIRED_BACKUP_COLUMNS = {
  sezon: [
    "yil",
    "ad",
    "durum",
    "is_default",
    "notlar",
    "created_at",
    "closed_at",
  ],
  kurbanlik_hesap: [
    "yil",
    "random_id",
    "number",
    "type",
    "special",
    "color_of_earring",
    "color_of_animal",
    "whose",
    "from_whom",
    "agreed_total",
    "price",
    "phone_number",
    "payment_method",
    "payment_status",
    "group_category",
    "address",
    "spray_paint_color",
    "note",
  ],
  buyukbas_hayvan: [
    "yil",
    "number",
    "toplam_hisse",
    "hayvan_fiyati",
    "hisse_birim_fiyat",
    "type",
    "special",
    "color_of_earring",
    "color_of_animal",
    "spray_paint_color",
    "from_whom",
    "group_category",
    "note",
    "created_at",
  ],
  buyukbas_hissedar: [
    "id",
    "yil",
    "hayvan_number",
    "whose",
    "phone_number",
    "alinan_hisse",
    "agreed_total",
    "price",
    "payment_method",
    "payment_status",
    "address",
    "note",
    "created_at",
  ],
  kurbanlik_hesap_history: [
    "id",
    "yil",
    "hayvan_number",
    "random_id",
    "snapshot",
    "recorded_at",
    "action",
  ],
} as const satisfies Record<BackupTableName, readonly string[]>;

export interface CollectBackupOptions {
  yil?: number;
  includeHistory?: boolean;
}

export interface BuildBackupPayloadInput {
  scope: BackupScope;
  includeHistory: boolean;
  exportedAt?: string;
  sezon: Sezon[];
  kurbanlik_hesap: Customer[];
  buyukbas_hayvan: BuyukbasHayvan[];
  buyukbas_hissedar: BuyukbasHissedar[];
  kurbanlik_hesap_history?: HistoryEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseBackupTable<T>(value: unknown, tableName: BackupTableName): T[] {
  if (!Array.isArray(value)) {
    throw new Error(`Yedek verisi geçersiz: '${tableName}' tablosu bir dizi olmalıdır.`);
  }

  const requiredColumns = REQUIRED_BACKUP_COLUMNS[tableName];
  value.forEach((row, index) => {
    if (!isRecord(row)) {
      throw new Error(
        `Yedek verisi geçersiz: '${tableName}' tablosunun ${index + 1}. satırı nesne değil.`
      );
    }

    const missingColumn = requiredColumns.find(
      (column) => !Object.prototype.hasOwnProperty.call(row, column)
    );
    if (missingColumn) {
      throw new Error(
        `Yedek şeması geçersiz: '${tableName}' tablosunun ${index + 1}. satırında '${missingColumn}' kolonu eksik.`
      );
    }
  });

  return value as T[];
}

function parseBackupRpcData(value: unknown): DatabaseBackupPayload["tables"] {
  if (!isRecord(value)) {
    throw new Error("Yedek verisi geçersiz: RPC yanıtı bir nesne olmalıdır.");
  }

  return {
    sezon: parseBackupTable<Sezon>(value.sezon, "sezon"),
    kurbanlik_hesap: parseBackupTable<Customer>(value.kurbanlik_hesap, "kurbanlik_hesap"),
    buyukbas_hayvan: parseBackupTable<BuyukbasHayvan>(
      value.buyukbas_hayvan,
      "buyukbas_hayvan"
    ),
    buyukbas_hissedar: parseBackupTable<BuyukbasHissedar>(
      value.buyukbas_hissedar,
      "buyukbas_hissedar"
    ),
    kurbanlik_hesap_history: parseBackupTable<HistoryEntry>(
      value.kurbanlik_hesap_history,
      "kurbanlik_hesap_history"
    ),
  };
}

function toFiniteNumber(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Toplanan ham tablo dizilerinden deterministik sıralı, doğrulama toplamlı
 * `DatabaseBackupPayload` nesnesini oluşturur.
 */
export function buildBackupPayload(input: BuildBackupPayloadInput): DatabaseBackupPayload {
  const sezon = [...input.sezon].sort((a, b) => a.yil - b.yil);

  const kurbanlik_hesap = [...input.kurbanlik_hesap].sort((a, b) => {
    if (a.yil !== b.yil) return a.yil - b.yil;
    const numCmp = compareHayvanNumarasi(a.number ?? "", b.number ?? "");
    if (numCmp !== 0) return numCmp;
    return (a.random_id ?? "").localeCompare(b.random_id ?? "");
  });

  const buyukbas_hayvan = [...input.buyukbas_hayvan].sort((a, b) => {
    if (a.yil !== b.yil) return a.yil - b.yil;
    return compareHayvanNumarasi(a.number ?? "", b.number ?? "");
  });

  const buyukbas_hissedar = [...input.buyukbas_hissedar].sort((a, b) => {
    if (a.yil !== b.yil) return a.yil - b.yil;
    const numCmp = compareHayvanNumarasi(a.hayvan_number ?? "", b.hayvan_number ?? "");
    if (numCmp !== 0) return numCmp;
    const createdCmp = (a.created_at ?? "").localeCompare(b.created_at ?? "");
    if (createdCmp !== 0) return createdCmp;
    return (a.id ?? "").localeCompare(b.id ?? "");
  });

  const kurbanlik_hesap_history = input.includeHistory
    ? [...(input.kurbanlik_hesap_history ?? [])].sort((a, b) => {
        const timeCmp = (a.recorded_at ?? "").localeCompare(b.recorded_at ?? "");
        if (timeCmp !== 0) return timeCmp;
        return (a.id ?? "").localeCompare(b.id ?? "");
      })
    : [];

  const total_kucukbas_agreed = kurbanlik_hesap.reduce(
    (sum, row) => sum + toFiniteNumber(row.agreed_total ?? row.price ?? 0),
    0
  );

  const total_buyukbas_hayvan_fiyati = buyukbas_hayvan.reduce(
    (sum, row) => sum + toFiniteNumber(row.hayvan_fiyati ?? 0),
    0
  );

  return {
    metadata: {
      version: BACKUP_VERSION,
      exported_at: input.exportedAt ?? new Date().toISOString(),
      scope: input.scope,
      include_history: input.includeHistory,
      counts: {
        sezon: sezon.length,
        kurbanlik_hesap: kurbanlik_hesap.length,
        buyukbas_hayvan: buyukbas_hayvan.length,
        buyukbas_hissedar: buyukbas_hissedar.length,
        kurbanlik_hesap_history: kurbanlik_hesap_history.length,
      },
      verification: {
        total_kucukbas_agreed,
        total_buyukbas_hayvan_fiyati,
      },
    },
    tables: {
      sezon,
      kurbanlik_hesap,
      buyukbas_hayvan,
      buyukbas_hissedar,
      kurbanlik_hesap_history,
    },
  };
}

/**
 * Tüm tabloları PostgreSQL'deki tek snapshot'tan dışa aktaran RPC'yi çağırır.
 * RPC veya beklenen şema kullanılamıyorsa eksik yedek üretmek yerine hata verir.
 */
export async function collectBackupData(
  supabase: SupabaseClient,
  options?: CollectBackupOptions
): Promise<DatabaseBackupPayload> {
  const yil = options?.yil;
  const includeHistory = options?.includeHistory ?? true;
  const scope: BackupScope = yil !== undefined ? yil : "all";

  const { data, error } = await supabase.rpc(BACKUP_RPC_NAME, {
    p_yil: yil ?? null,
    p_include_history: includeHistory,
  });

  if (error) {
    throw new Error(`Yedek verisi alınamadı: ${error.message}`);
  }

  return buildBackupPayload({
    scope,
    includeHistory,
    ...parseBackupRpcData(data),
  });
}

function escapeSqlStringLiteral(raw: string): string {
  // PostgreSQL text/jsonb NUL baytlarını kabul etmez.
  const clean = raw.replace(/\0/g, "");
  const needsEscapePrefix =
    clean.includes("\\") || clean.includes("\n") || clean.includes("\r") || clean.includes("\t");

  if (!needsEscapePrefix) {
    return `'${clean.replace(/'/g, "''")}'`;
  }

  const escaped = clean
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "''")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");

  return `E'${escaped}'`;
}

/**
 * Değerleri PostgreSQL SQL literal'ına güvenli şekilde dönüştürür.
 */
export function escapeSqlValue(
  value: unknown,
  options?: { jsonb?: boolean }
): string {
  if (value === null || value === undefined) {
    return "NULL";
  }

  if (options?.jsonb) {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return "NULL";
    return `${escapeSqlStringLiteral(serialized)}::jsonb`;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "NULL";
  }

  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  if (value instanceof Date) {
    return Number.isFinite(value.getTime())
      ? escapeSqlStringLiteral(value.toISOString())
      : "NULL";
  }

  if (typeof value === "object") {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return "NULL";
    return `${escapeSqlStringLiteral(serialized)}::jsonb`;
  }

  return escapeSqlStringLiteral(String(value));
}

function buildInsertStatement(
  tableIdentifier: string,
  columns: readonly string[],
  rows: readonly unknown[][],
  conflictClause: string
): string[] {
  if (rows.length === 0) return [];

  const lines: string[] = [];
  const colList = columns.join(", ");

  for (const row of rows) {
    lines.push(`INSERT INTO ${tableIdentifier} (${colList})`);
    lines.push(`VALUES (${row.join(", ")})`);
    lines.push(`${conflictClause};`);
  }

  return lines;
}

function buildHistoryTriggerToggle(action: "DISABLE" | "ENABLE"): string[] {
  const tableName = 'public."kurbanlık_hesap"';
  const triggerNames = ["kurbanlik_hesap_history_ins", "kurbanlik_hesap_history_ud"];
  const lines = ["DO $$", "BEGIN"];

  for (const triggerName of triggerNames) {
    lines.push(
      "  IF EXISTS (",
      "    SELECT 1",
      "    FROM pg_trigger AS t",
      `    WHERE t.tgrelid = '${tableName}'::regclass`,
      `      AND t.tgname = '${triggerName}'`,
      "  ) THEN",
      `    ALTER TABLE ${tableName} ${action} TRIGGER ${triggerName};`,
      "  END IF;"
    );
  }

  lines.push("END $$;");
  return lines;
}

/**
 * Yedek payload'ından FK sırasına ve PostgreSQL tetikleyicilerine uyumlu,
 * atomik (`BEGIN; ... COMMIT;`) geri yükleme SQL betiği üretir.
 */
export function generateBackupSql(payload: DatabaseBackupPayload): string {
  const { metadata, tables } = payload;
  const scopeLabel = metadata.scope === "all" ? "Tum Sezonlar (all)" : `${metadata.scope} Sezonu`;

  const lines: string[] = [
    "-- =============================================================================",
    "-- Kurbanlık Hesap Tam Veritabanı Yedeği (PostgreSQL / Supabase)",
    `-- Sürüm             : ${metadata.version}`,
    `-- Dışa Aktarım      : ${metadata.exported_at}`,
    `-- Kapsam            : ${scopeLabel}`,
    `-- Geçmiş Dahil      : ${metadata.include_history ? "Evet" : "Hayır"}`,
    `-- Satır Sayıları    : sezon=${metadata.counts.sezon}, kurbanlık_hesap=${metadata.counts.kurbanlik_hesap}, buyukbas_hayvan=${metadata.counts.buyukbas_hayvan}, buyukbas_hissedar=${metadata.counts.buyukbas_hissedar}, kurbanlik_hesap_history=${metadata.counts.kurbanlik_hesap_history}`,
    `-- Finansal Doğrulama: Küçükbaş Anlaşılan=${metadata.verification.total_kucukbas_agreed}, Büyükbaş Hayvan=${metadata.verification.total_buyukbas_hayvan_fiyati}`,
    "--",
    "-- GERİ YÜKLEME NOTLARI:",
    "-- 1. Bu betik hedef veritabanında şema migrasyonları uygulandıktan sonra çalıştırılmalıdır.",
    "-- 2. Kapalı ('kapali') sezonlar check_sezon_acik_trigger tarafından engellenmemek için",
    "--    önce 'acik' olarak eklenir ve çocuk tablolar yüklendikten sonra 'kapali' durumuna getirilir.",
    "-- 3. Müşteri kayıtları yüklenirken kurbanlik_hesap_history_ins ve kurbanlik_hesap_history_ud",
    "--    tetikleyicileri geçici olarak devre dışı bırakılır ve ardından yeniden etkinleştirilir.",
    "--    Böylece geri yükleme, yedekte bulunmayan yeni create/update geçmişi üretmez.",
    "-- =============================================================================",
    "",
    "BEGIN;",
    "",
  ];

  // 1. public.sezon
  lines.push("-- 1. Sezonlar (public.sezon)");
  const closedSeasons = tables.sezon.filter((s) => s.durum === "kapali");
  const hasDefaultSeason = tables.sezon.some((s) => Boolean(s.is_default));

  if (hasDefaultSeason) {
    // sezon_single_default partial unique index çakışmasını önle
    lines.push("UPDATE public.sezon SET is_default = false WHERE is_default = true;");
  }

  const sezonRows = tables.sezon.map((s) => [
    escapeSqlValue(s.yil),
    escapeSqlValue(s.ad),
    // Kapalı sezonlara çocuk kayıt yazılabilmesi için geçici olarak 'acik' ekle
    escapeSqlValue("acik"),
    escapeSqlValue(s.is_default),
    escapeSqlValue(s.notlar),
    escapeSqlValue(s.created_at),
    escapeSqlValue(s.closed_at),
  ]);

  lines.push(
    ...buildInsertStatement(
      "public.sezon",
      ["yil", "ad", "durum", "is_default", "notlar", "created_at", "closed_at"],
      sezonRows,
      "ON CONFLICT (yil) DO UPDATE SET ad = EXCLUDED.ad, durum = EXCLUDED.durum, is_default = EXCLUDED.is_default, notlar = EXCLUDED.notlar, created_at = EXCLUDED.created_at, closed_at = EXCLUDED.closed_at"
    )
  );
  lines.push("");

  // 2. public."kurbanlık_hesap"
  lines.push('-- 2. Küçükbaş Müşteri Kayıtları (public."kurbanlık_hesap")');
  // Müşteri INSERT/UPDATE işlemleri, yedekteki geçmişle aynı sonucu vermek için
  // her zaman history tetikleyicilerinden bağımsız çalıştırılır.
  const shouldDisableHistoryTriggers = tables.kurbanlik_hesap.length > 0;

  if (shouldDisableHistoryTriggers) {
    lines.push(...buildHistoryTriggerToggle("DISABLE"));
  }

  const kucukbasRows = tables.kurbanlik_hesap.map((c) => [
    escapeSqlValue(c.yil),
    escapeSqlValue(c.random_id),
    escapeSqlValue(c.number),
    escapeSqlValue(c.type),
    escapeSqlValue(c.special),
    escapeSqlValue(c.color_of_earring),
    escapeSqlValue(c.color_of_animal),
    escapeSqlValue(c.whose),
    escapeSqlValue(c.from_whom),
    escapeSqlValue(c.agreed_total),
    escapeSqlValue(c.price),
    escapeSqlValue(c.phone_number),
    escapeSqlValue(c.payment_method),
    escapeSqlValue(c.payment_status),
    escapeSqlValue(c.group_category),
    escapeSqlValue(c.address),
    escapeSqlValue(c.spray_paint_color),
    escapeSqlValue(c.note),
  ]);

  lines.push(
    ...buildInsertStatement(
      'public."kurbanlık_hesap"',
      [
        "yil",
        "random_id",
        "number",
        "type",
        "special",
        "color_of_earring",
        "color_of_animal",
        "whose",
        "from_whom",
        "agreed_total",
        "price",
        "phone_number",
        "payment_method",
        "payment_status",
        "group_category",
        "address",
        "spray_paint_color",
        "note",
      ],
      kucukbasRows,
      "ON CONFLICT (random_id, number) DO UPDATE SET yil = EXCLUDED.yil, type = EXCLUDED.type, special = EXCLUDED.special, color_of_earring = EXCLUDED.color_of_earring, color_of_animal = EXCLUDED.color_of_animal, whose = EXCLUDED.whose, from_whom = EXCLUDED.from_whom, agreed_total = EXCLUDED.agreed_total, price = EXCLUDED.price, phone_number = EXCLUDED.phone_number, payment_method = EXCLUDED.payment_method, payment_status = EXCLUDED.payment_status, group_category = EXCLUDED.group_category, address = EXCLUDED.address, spray_paint_color = EXCLUDED.spray_paint_color, note = EXCLUDED.note"
    )
  );

  if (shouldDisableHistoryTriggers) {
    lines.push(...buildHistoryTriggerToggle("ENABLE"));
  }
  lines.push("");

  // 3. public.buyukbas_hayvan
  lines.push("-- 3. Büyükbaş Hayvanlar (public.buyukbas_hayvan)");
  const buyukbasRows = tables.buyukbas_hayvan.map((h) => [
    escapeSqlValue(h.yil),
    escapeSqlValue(h.number),
    escapeSqlValue(h.toplam_hisse),
    escapeSqlValue(h.hayvan_fiyati),
    escapeSqlValue(h.hisse_birim_fiyat),
    escapeSqlValue(h.type),
    escapeSqlValue(h.special),
    escapeSqlValue(h.color_of_earring),
    escapeSqlValue(h.color_of_animal),
    escapeSqlValue(h.spray_paint_color),
    escapeSqlValue(h.from_whom),
    escapeSqlValue(h.group_category),
    escapeSqlValue(h.note),
    escapeSqlValue(h.created_at),
  ]);

  lines.push(
    ...buildInsertStatement(
      "public.buyukbas_hayvan",
      [
        "yil",
        "number",
        "toplam_hisse",
        "hayvan_fiyati",
        "hisse_birim_fiyat",
        "type",
        "special",
        "color_of_earring",
        "color_of_animal",
        "spray_paint_color",
        "from_whom",
        "group_category",
        "note",
        "created_at",
      ],
      buyukbasRows,
      "ON CONFLICT (yil, number) DO UPDATE SET toplam_hisse = EXCLUDED.toplam_hisse, hayvan_fiyati = EXCLUDED.hayvan_fiyati, hisse_birim_fiyat = EXCLUDED.hisse_birim_fiyat, type = EXCLUDED.type, special = EXCLUDED.special, color_of_earring = EXCLUDED.color_of_earring, color_of_animal = EXCLUDED.color_of_animal, spray_paint_color = EXCLUDED.spray_paint_color, from_whom = EXCLUDED.from_whom, group_category = EXCLUDED.group_category, note = EXCLUDED.note, created_at = EXCLUDED.created_at"
    )
  );
  lines.push("");

  // 4. public.buyukbas_hissedar
  lines.push("-- 4. Büyükbaş Hissedarlar (public.buyukbas_hissedar)");
  const hissedarRows = tables.buyukbas_hissedar.map((hs) => [
    escapeSqlValue(hs.id),
    escapeSqlValue(hs.yil),
    escapeSqlValue(hs.hayvan_number),
    escapeSqlValue(hs.whose),
    escapeSqlValue(hs.phone_number),
    escapeSqlValue(hs.alinan_hisse),
    escapeSqlValue(hs.agreed_total),
    escapeSqlValue(hs.price),
    escapeSqlValue(hs.payment_method),
    escapeSqlValue(hs.payment_status),
    escapeSqlValue(hs.address),
    escapeSqlValue(hs.note),
    escapeSqlValue(hs.created_at),
  ]);

  lines.push(
    ...buildInsertStatement(
      "public.buyukbas_hissedar",
      [
        "id",
        "yil",
        "hayvan_number",
        "whose",
        "phone_number",
        "alinan_hisse",
        "agreed_total",
        "price",
        "payment_method",
        "payment_status",
        "address",
        "note",
        "created_at",
      ],
      hissedarRows,
      "ON CONFLICT (id) DO UPDATE SET yil = EXCLUDED.yil, hayvan_number = EXCLUDED.hayvan_number, whose = EXCLUDED.whose, phone_number = EXCLUDED.phone_number, alinan_hisse = EXCLUDED.alinan_hisse, agreed_total = EXCLUDED.agreed_total, price = EXCLUDED.price, payment_method = EXCLUDED.payment_method, payment_status = EXCLUDED.payment_status, address = EXCLUDED.address, note = EXCLUDED.note, created_at = EXCLUDED.created_at"
    )
  );
  lines.push("");

  // 5. public.kurbanlik_hesap_history
  if (metadata.include_history && tables.kurbanlik_hesap_history.length > 0) {
    lines.push("-- 5. Değişiklik Geçmişi (public.kurbanlik_hesap_history)");
    const historyRows = tables.kurbanlik_hesap_history.map((entry) => [
      escapeSqlValue(entry.id),
      escapeSqlValue(entry.yil),
      escapeSqlValue(entry.hayvan_number),
      escapeSqlValue(entry.random_id),
      escapeSqlValue(entry.snapshot, { jsonb: true }),
      escapeSqlValue(entry.recorded_at),
      escapeSqlValue(entry.action),
    ]);

    lines.push(
      ...buildInsertStatement(
        "public.kurbanlik_hesap_history",
        ["id", "yil", "hayvan_number", "random_id", "snapshot", "recorded_at", "action"],
        historyRows,
        "ON CONFLICT (id) DO UPDATE SET yil = EXCLUDED.yil, hayvan_number = EXCLUDED.hayvan_number, random_id = EXCLUDED.random_id, snapshot = EXCLUDED.snapshot, recorded_at = EXCLUDED.recorded_at, action = EXCLUDED.action"
      )
    );
    lines.push("");
  }

  // Kapalı sezonların durumunu geri yükle (çocuk tablo eklemeleri tamamlandıktan sonra)
  if (closedSeasons.length > 0) {
    lines.push("-- 6. Kapalı Sezon Durumlarını Geri Yükle");
    for (const s of closedSeasons) {
      lines.push(
        `UPDATE public.sezon SET durum = 'kapali', closed_at = ${escapeSqlValue(s.closed_at)} WHERE yil = ${escapeSqlValue(s.yil)};`
      );
    }
    lines.push("");
  }

  lines.push("COMMIT;");
  lines.push("");

  return lines.join("\n");
}

/**
 * Yedek payload'ından çoklu sayfalara sahip bir Excel (.xlsx) Buffer üretir.
 */
export function generateBackupExcelBuffer(payload: DatabaseBackupPayload): Buffer {
  const { metadata, tables } = payload;
  const wb = XLSX.utils.book_new();

  // 1. Özet & Doğrulama
  const summaryRows: unknown[][] = [
    ["Kurbanlık Hesap Tam Veritabanı Yedeği"],
    ["Yedek Sürümü", metadata.version],
    ["Dışa Aktarım Zamanı", metadata.exported_at],
    ["Kapsam", metadata.scope === "all" ? "Tüm Sezonlar" : metadata.scope],
    ["Değişiklik Geçmişi Dahil", metadata.include_history ? "Evet" : "Hayır"],
    [],
    ["Tablo", "Satır Sayısı"],
    ["Sezonlar (sezon)", metadata.counts.sezon],
    ["Küçükbaş (kurbanlık_hesap)", metadata.counts.kurbanlik_hesap],
    ["Büyükbaş Hayvan (buyukbas_hayvan)", metadata.counts.buyukbas_hayvan],
    ["Büyükbaş Hissedar (buyukbas_hissedar)", metadata.counts.buyukbas_hissedar],
    ["Değişiklik Geçmişi (kurbanlik_hesap_history)", metadata.counts.kurbanlik_hesap_history],
    [],
    ["Finansal Doğrulama Kalemi", "Tutar (TL)"],
    ["Küçükbaş Toplam Anlaşılan Tutar", metadata.verification.total_kucukbas_agreed],
    ["Büyükbaş Toplam Hayvan Fiyatı", metadata.verification.total_buyukbas_hayvan_fiyati],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), "Ozet Dogrulama");

  // 2. Sezonlar
  const sezonHeaders = ["Yıl", "Sezon Adı", "Durum", "Varsayılan", "Notlar", "Oluşturulma", "Kapanış"];
  const sezonRows = tables.sezon.map((s) => [
    s.yil,
    s.ad,
    s.durum,
    s.is_default ? "Evet" : "Hayır",
    s.notlar ?? "",
    s.created_at ?? "",
    s.closed_at ?? "",
  ]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([sezonHeaders, ...sezonRows]), "Sezonlar");

  // 3. Küçükbaş
  const kHeaders = [
    "Yıl",
    "Random ID",
    "Numara",
    "Cins",
    "Özellik",
    "Küpe Rengi",
    "Hayvan Rengi",
    "Sıkılan Boya",
    "Sahip",
    "Kimden",
    "Anlaşılan Tutar (TL)",
    "Kalan / Fiyat (TL)",
    "Telefon",
    "Ödeme Detayı",
    "Ödeme Durumu",
    "Grup Kategorisi",
    "Adres",
    "Not",
  ];
  const kRows = tables.kurbanlik_hesap.map((c) => [
    c.yil,
    c.random_id,
    c.number,
    c.type,
    c.special,
    c.color_of_earring,
    c.color_of_animal,
    c.spray_paint_color,
    c.whose,
    c.from_whom,
    c.agreed_total ?? c.price,
    c.price,
    formatPhoneDisplay(c.phone_number),
    c.payment_method,
    c.payment_status,
    c.group_category,
    c.address,
    c.note ?? "",
  ]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([kHeaders, ...kRows]), "Kucukbas");

  // 4. Büyükbaş Hayvan
  const bbHeaders = [
    "Yıl",
    "Numara",
    "Toplam Hisse",
    "Hayvan Fiyatı (TL)",
    "Hisse Birim Fiyat (TL)",
    "Cins",
    "Özellik",
    "Küpe Rengi",
    "Hayvan Rengi",
    "Sıkılan Boya",
    "Kimden",
    "Grup Kategorisi",
    "Not",
    "Oluşturulma",
  ];
  const bbRows = tables.buyukbas_hayvan.map((h) => [
    h.yil,
    h.number,
    h.toplam_hisse,
    h.hayvan_fiyati,
    h.hisse_birim_fiyat,
    h.type,
    h.special,
    h.color_of_earring,
    h.color_of_animal,
    h.spray_paint_color,
    h.from_whom,
    h.group_category,
    h.note ?? "",
    h.created_at ?? "",
  ]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([bbHeaders, ...bbRows]), "Buyukbas Hayvan");

  // 5. Büyükbaş Hissedar
  const hsHeaders = [
    "ID",
    "Yıl",
    "Hayvan No",
    "Sahip",
    "Telefon",
    "Alınan Hisse",
    "Anlaşılan Tutar (TL)",
    "Kalan / Fiyat (TL)",
    "Ödeme Detayı",
    "Ödeme Durumu",
    "Adres",
    "Not",
    "Oluşturulma",
  ];
  const hsRows = tables.buyukbas_hissedar.map((hs) => [
    hs.id,
    hs.yil,
    hs.hayvan_number,
    hs.whose,
    formatPhoneDisplay(hs.phone_number),
    hs.alinan_hisse,
    hs.agreed_total,
    hs.price,
    hs.payment_method,
    hs.payment_status,
    hs.address,
    hs.note ?? "",
    hs.created_at ?? "",
  ]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([hsHeaders, ...hsRows]), "Buyukbas Hissedar");

  // 6. Değişiklik Geçmişi (opsiyonel)
  if (metadata.include_history) {
    const histHeaders = [
      "ID",
      "Yıl",
      "Hayvan No",
      "Random ID",
      "İşlem",
      "Kayıt Zamanı",
      "Snapshot (JSON)",
    ];
    const histRows = tables.kurbanlik_hesap_history.map((entry) => [
      entry.id,
      entry.yil ?? "",
      entry.hayvan_number,
      entry.random_id ?? "",
      entry.action,
      entry.recorded_at,
      JSON.stringify(entry.snapshot ?? {}),
    ]);
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([histHeaders, ...histRows]),
      "Degisiklik Gecmisi"
    );
  }

  const out = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer | Uint8Array;
  return Buffer.isBuffer(out) ? out : Buffer.from(out);
}
