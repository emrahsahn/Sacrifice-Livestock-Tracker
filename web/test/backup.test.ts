import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import {
  buildBackupPayload,
  collectBackupData,
  escapeSqlValue,
  generateBackupExcelBuffer,
  generateBackupSql,
  type DatabaseBackupPayload,
} from "../src/lib/backup";
import type {
  BuyukbasHayvan,
  BuyukbasHissedar,
  Customer,
  HistoryEntry,
  Sezon,
} from "../src/lib/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const sampleSeasons: Sezon[] = [
  {
    yil: 2026,
    ad: "2026 Kurban Sezonu",
    durum: "acik",
    is_default: true,
    notlar: "Aktif sezon",
    created_at: "2026-01-01T00:00:00.000Z",
    closed_at: null,
  },
  {
    yil: 2025,
    ad: "2025 Kurban Sezonu",
    durum: "kapali",
    is_default: false,
    notlar: "Geçmiş kapalı sezon",
    created_at: "2025-01-01T00:00:00.000Z",
    closed_at: "2025-06-15T18:30:00.000Z",
  },
];

const sampleCustomers: Customer[] = [
  {
    yil: 2025,
    random_id: "abc1234567",
    number: "102",
    type: "Koç",
    special: "Şahin'in kurbanı",
    color_of_earring: "Sarı",
    color_of_animal: "Beyaz",
    whose: "Ahmet Yılmaz",
    from_whom: "Çiftlik A",
    agreed_total: 22000,
    price: 0,
    phone_number: "05321112233",
    payment_method: "Nakit",
    payment_status: "Ödendi",
    group_category: "1.Gün Kesilecek Küçük Mallar",
    address: "İstiklal Cad. No:5",
    spray_paint_color: "Mavi",
    note: "İlk satır\nİkinci satır \\ test",
  },
  {
    yil: 2026,
    random_id: "xyz9876543",
    number: "10, 11",
    type: "Koyun",
    special: "",
    color_of_earring: "Kırmızı",
    color_of_animal: "Kahverengi",
    whose: "Fatma Öztürk",
    from_whom: "Çiftlik B",
    agreed_total: null,
    price: 30000,
    phone_number: "05334445566",
    payment_method: "Kısmi",
    payment_status: "Kısmi Ödeme",
    group_category: "2.Gün Kesilecek Küçük Mallar",
    address: "Çınar Mah.",
    spray_paint_color: "Yeşil",
    note: null,
  },
];

const sampleBuyukbas: BuyukbasHayvan[] = [
  {
    yil: 2025,
    number: "B-1",
    toplam_hisse: 7,
    hayvan_fiyati: 140000,
    hisse_birim_fiyat: 20000,
    type: "Tosun",
    special: "",
    color_of_earring: "Turuncu",
    color_of_animal: "Siyah",
    spray_paint_color: "Kırmızı",
    from_whom: "Besi Çiftliği",
    group_category: "1.Gün Kesilecek Büyük Mallar",
    note: "Kapalı sezon büyükbaş",
    created_at: "2025-05-01T10:00:00.000Z",
  },
];

const sampleHissedarlar: BuyukbasHissedar[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    yil: 2025,
    hayvan_number: "B-1",
    whose: "Mehmet Şimşek",
    phone_number: "05559998877",
    alinan_hisse: 2,
    agreed_total: 40000,
    price: 10000,
    payment_method: "Havale",
    payment_status: "Kısmi Ödeme",
    address: "Köy Meydanı",
    note: "Hissedar 'notu'",
    created_at: "2025-05-02T12:00:00.000Z",
  },
];

const sampleHistory: HistoryEntry[] = [
  {
    id: "22222222-2222-4222-8222-222222222222",
    yil: 2025,
    hayvan_number: "102",
    random_id: "abc1234567",
    action: "create",
    recorded_at: "2025-05-10T09:00:00.000Z",
    snapshot: {
      yil: 2025,
      random_id: "abc1234567",
      number: "102",
      whose: "Ahmet Yılmaz",
      note: "Ali'nin kaydı\nSatır 2",
      price: 22000,
    },
  },
];

describe("escapeSqlValue", () => {
  it("handles NULL, undefined, booleans, and finite/non-finite numbers", () => {
    expect(escapeSqlValue(null)).toBe("NULL");
    expect(escapeSqlValue(undefined)).toBe("NULL");
    expect(escapeSqlValue(true)).toBe("true");
    expect(escapeSqlValue(false)).toBe("false");
    expect(escapeSqlValue(0)).toBe("0");
    expect(escapeSqlValue(1234.5)).toBe("1234.5");
    expect(escapeSqlValue(Number.NaN)).toBe("NULL");
    expect(escapeSqlValue(Number.POSITIVE_INFINITY)).toBe("NULL");
  });

  it("safely escapes single quotes, backslashes, newlines, and preserves Turkish characters", () => {
    expect(escapeSqlValue("Ali'nin koyunu")).toBe("'Ali''nin koyunu'");
    expect(escapeSqlValue("ğüşıöçĞÜŞİÖÇ kurbanlık")).toBe("'ğüşıöçĞÜŞİÖÇ kurbanlık'");
    expect(escapeSqlValue("Satır 1\nSatır 2\r\nSon")).toBe("E'Satır 1\\nSatır 2\\r\\nSon'");
    expect(escapeSqlValue("C:\\yedek\\dosya")).toBe("E'C:\\\\yedek\\\\dosya'");
    expect(escapeSqlValue("Tek 'tırnak' ve \\ ve\nyeni satır")).toBe(
      "E'Tek ''tırnak'' ve \\\\ ve\\nyeni satır'"
    );
  });

  it("formats JSONB values safely", () => {
    const jsonbSql = escapeSqlValue(
      { whose: "Ali'nin", note: "satır1\nsatır2", path: "a\\b" },
      { jsonb: true }
    );
    expect(jsonbSql).toMatch(/^E'.*'::jsonb$/);
    expect(jsonbSql).toContain("Ali''nin");
    expect(jsonbSql).toContain("\\\\n");
    expect(jsonbSql).toContain("\\\\\\\\");

    expect(escapeSqlValue({ ad: "Şakir" }, { jsonb: true })).toBe('\'{"ad":"Şakir"}\'::jsonb');
  });
});

describe("collectBackupData", () => {
  function createRpcClient(data: unknown, error: { message: string } | null = null) {
    const rpc = vi.fn().mockResolvedValue({ data, error });
    return {
      rpc,
      client: { rpc } as unknown as SupabaseClient,
    };
  }

  function createRpcTables(overrides?: Partial<Record<keyof DatabaseBackupPayload["tables"], unknown>>) {
    return {
      sezon: sampleSeasons,
      kurbanlik_hesap: sampleCustomers,
      buyukbas_hayvan: sampleBuyukbas,
      buyukbas_hissedar: sampleHissedarlar,
      kurbanlik_hesap_history: sampleHistory,
      ...overrides,
    };
  }

  it("reads every table through one consistent PostgreSQL RPC call", async () => {
    const tables = createRpcTables({
      sezon: [sampleSeasons[1]],
      kurbanlik_hesap: [sampleCustomers[0]],
      buyukbas_hayvan: [sampleBuyukbas[0]],
      buyukbas_hissedar: [sampleHissedarlar[0]],
      kurbanlik_hesap_history: [],
    });
    const { rpc, client } = createRpcClient(tables);

    const payload = await collectBackupData(client, { yil: 2025, includeHistory: true });

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("export_backup_data", {
      p_yil: 2025,
      p_include_history: true,
    });
    expect(payload.metadata.scope).toBe(2025);
    expect(payload.metadata.counts).toEqual({
      sezon: 1,
      kurbanlik_hesap: 1,
      buyukbas_hayvan: 1,
      buyukbas_hissedar: 1,
      kurbanlik_hesap_history: 0,
    });
  });

  it("passes all seasons and history defaults to the RPC", async () => {
    const { rpc, client } = createRpcClient(createRpcTables());

    const payload = await collectBackupData(client);

    expect(rpc).toHaveBeenCalledWith("export_backup_data", {
      p_yil: null,
      p_include_history: true,
    });
    expect(payload.metadata.scope).toBe("all");
    expect(payload.metadata.include_history).toBe(true);
  });

  it("fails loudly when the backup RPC returns an error", async () => {
    const { client } = createRpcClient(null, { message: "permission denied" });

    await expect(collectBackupData(client)).rejects.toThrow(
      "Yedek verisi alınamadı: permission denied"
    );
  });

  it("fails when the RPC response is not an object", async () => {
    const { client } = createRpcClient([]);

    await expect(collectBackupData(client)).rejects.toThrow(
      "Yedek verisi geçersiz: RPC yanıtı bir nesne olmalıdır."
    );
  });

  it("fails when a required table column is missing instead of exporting incomplete data", async () => {
    const historyWithoutRandomId = { ...sampleHistory[0] };
    delete historyWithoutRandomId.random_id;
    const { client } = createRpcClient(
      createRpcTables({ kurbanlik_hesap_history: [historyWithoutRandomId] })
    );

    await expect(collectBackupData(client)).rejects.toThrow(
      "Yedek şeması geçersiz: 'kurbanlik_hesap_history' tablosunun 1. satırında 'random_id' kolonu eksik."
    );
  });
});

describe("buildBackupPayload", () => {
  it("computes counts, financial verification totals, and deterministic ordering", () => {
    const payload = buildBackupPayload({
      scope: "all",
      includeHistory: true,
      exportedAt: "2026-05-01T12:00:00.000Z",
      sezon: sampleSeasons,
      kurbanlik_hesap: sampleCustomers,
      buyukbas_hayvan: sampleBuyukbas,
      buyukbas_hissedar: sampleHissedarlar,
      kurbanlik_hesap_history: sampleHistory,
    });

    expect(payload.metadata.version).toBe("1.0");
    expect(payload.metadata.exported_at).toBe("2026-05-01T12:00:00.000Z");
    expect(payload.metadata.counts).toEqual({
      sezon: 2,
      kurbanlik_hesap: 2,
      buyukbas_hayvan: 1,
      buyukbas_hissedar: 1,
      kurbanlik_hesap_history: 1,
    });
    // 22000 (agreed_total) + 30000 (fallback to price when agreed_total is null)
    expect(payload.metadata.verification.total_kucukbas_agreed).toBe(52000);
    expect(payload.metadata.verification.total_buyukbas_hayvan_fiyati).toBe(140000);
    // Sezonlar sorted ascending by yil
    expect(payload.tables.sezon.map((s) => s.yil)).toEqual([2025, 2026]);
  });

  it("drops history rows when includeHistory is false", () => {
    const payload = buildBackupPayload({
      scope: "all",
      includeHistory: false,
      exportedAt: "2026-05-01T12:00:00.000Z",
      sezon: sampleSeasons,
      kurbanlik_hesap: sampleCustomers,
      buyukbas_hayvan: sampleBuyukbas,
      buyukbas_hissedar: sampleHissedarlar,
      kurbanlik_hesap_history: sampleHistory,
    });

    expect(payload.metadata.include_history).toBe(false);
    expect(payload.metadata.counts.kurbanlik_hesap_history).toBe(0);
    expect(payload.tables.kurbanlik_hesap_history).toEqual([]);
  });
});

describe("generateBackupSql", () => {
  it("generates transactional SQL in FK order with escaping and closed-season trigger handling", () => {
    const payload = buildBackupPayload({
      scope: "all",
      includeHistory: true,
      exportedAt: "2026-05-01T12:00:00.000Z",
      sezon: sampleSeasons,
      kurbanlik_hesap: sampleCustomers,
      buyukbas_hayvan: sampleBuyukbas,
      buyukbas_hissedar: sampleHissedarlar,
      kurbanlik_hesap_history: sampleHistory,
    });

    const sql = generateBackupSql(payload);

    expect(sql).toContain("BEGIN;");
    expect(sql).toContain("COMMIT;");
    expect(sql).toContain("-- Dışa Aktarım      : 2026-05-01T12:00:00.000Z");

    // FK insertion order check
    const idxSezon = sql.indexOf("INSERT INTO public.sezon (");
    const idxKucukbas = sql.indexOf('INSERT INTO public."kurbanlık_hesap" (');
    const idxBuyukbas = sql.indexOf("INSERT INTO public.buyukbas_hayvan (");
    const idxHissedar = sql.indexOf("INSERT INTO public.buyukbas_hissedar (");
    const idxHistory = sql.indexOf("INSERT INTO public.kurbanlik_hesap_history (");
    const idxCloseSeason = sql.indexOf("UPDATE public.sezon SET durum = 'kapali'");

    expect(idxSezon).toBeGreaterThan(-1);
    expect(idxKucukbas).toBeGreaterThan(idxSezon);
    expect(idxBuyukbas).toBeGreaterThan(idxKucukbas);
    expect(idxHissedar).toBeGreaterThan(idxBuyukbas);
    expect(idxHistory).toBeGreaterThan(idxHissedar);
    expect(idxCloseSeason).toBeGreaterThan(idxHissedar);

    // Closed season 2025 must initially be inserted as 'acik' so check_sezon_acik_trigger allows child inserts
    expect(sql).toContain("VALUES (2025, '2025 Kurban Sezonu', 'acik', false");
    expect(sql).toContain(
      "UPDATE public.sezon SET durum = 'kapali', closed_at = '2025-06-15T18:30:00.000Z' WHERE yil = 2025;"
    );

    // Trigger management for history insert & upsert (update)
    expect(sql).toContain(
      'ALTER TABLE public."kurbanlık_hesap" DISABLE TRIGGER kurbanlik_hesap_history_ins;'
    );
    expect(sql).toContain(
      'ALTER TABLE public."kurbanlık_hesap" DISABLE TRIGGER kurbanlik_hesap_history_ud;'
    );
    expect(sql).toContain(
      'ALTER TABLE public."kurbanlık_hesap" ENABLE TRIGGER kurbanlik_hesap_history_ins;'
    );
    expect(sql).toContain(
      'ALTER TABLE public."kurbanlık_hesap" ENABLE TRIGGER kurbanlik_hesap_history_ud;'
    );

    // Escaping checks: Turkish chars, quotes, newlines, backslashes, NULL, JSONB
    expect(sql).toContain("'Şahin''in kurbanı'");
    expect(sql).toContain("E'İlk satır\\nİkinci satır \\\\ test'");
    expect(sql).toContain("NULL");
    expect(sql).toContain("::jsonb");
    expect(sql).toContain("'Ahmet Yılmaz'");
  });

  it("omits history inserts but disables history triggers when includeHistory is false", () => {
    const payload = buildBackupPayload({
      scope: 2026,
      includeHistory: false,
      exportedAt: "2026-05-01T12:00:00.000Z",
      sezon: [sampleSeasons[0]],
      kurbanlik_hesap: [sampleCustomers[1]],
      buyukbas_hayvan: [],
      buyukbas_hissedar: [],
      kurbanlik_hesap_history: sampleHistory,
    });

    const sql = generateBackupSql(payload);

    expect(sql).toContain("-- Kapsam            : 2026 Sezonu");
    expect(sql).not.toContain("INSERT INTO public.kurbanlik_hesap_history");
    expect(sql).toContain(
      'ALTER TABLE public."kurbanlık_hesap" DISABLE TRIGGER kurbanlik_hesap_history_ins;'
    );
    expect(sql).toContain(
      'ALTER TABLE public."kurbanlık_hesap" DISABLE TRIGGER kurbanlik_hesap_history_ud;'
    );
    expect(sql).toContain(
      'ALTER TABLE public."kurbanlık_hesap" ENABLE TRIGGER kurbanlik_hesap_history_ins;'
    );
    expect(sql).toContain(
      'ALTER TABLE public."kurbanlık_hesap" ENABLE TRIGGER kurbanlik_hesap_history_ud;'
    );
    expect(sql.match(/t\.tgrelid = 'public\."kurbanlık_hesap"'::regclass/g)).toHaveLength(4);
    expect(sql).not.toContain("WHERE tgname =");
  });

  it("disables history triggers even when the source history is empty", () => {
    const payload = buildBackupPayload({
      scope: 2026,
      includeHistory: true,
      exportedAt: "2026-05-01T12:00:00.000Z",
      sezon: [sampleSeasons[0]],
      kurbanlik_hesap: [sampleCustomers[1]],
      buyukbas_hayvan: [],
      buyukbas_hissedar: [],
      kurbanlik_hesap_history: [],
    });

    const sql = generateBackupSql(payload);

    expect(sql).not.toContain("INSERT INTO public.kurbanlik_hesap_history");
    expect(sql).toContain("DISABLE TRIGGER kurbanlik_hesap_history_ins");
    expect(sql).toContain("DISABLE TRIGGER kurbanlik_hesap_history_ud");
    expect(sql).toContain("ENABLE TRIGGER kurbanlik_hesap_history_ins");
    expect(sql).toContain("ENABLE TRIGGER kurbanlik_hesap_history_ud");
  });

  it("preserves SQL NULL values instead of coercing them to defaults", () => {
    const nullableSeason: Sezon = { ...sampleSeasons[1], notlar: null };
    const nullableCustomer = {
      ...sampleCustomers[0],
      type: null,
      special: null,
      color_of_earring: null,
      color_of_animal: null,
      whose: null,
      from_whom: null,
      agreed_total: null,
      price: null,
      phone_number: null,
      payment_method: null,
      payment_status: null,
      group_category: null,
      address: null,
      spray_paint_color: null,
      note: null,
    } as unknown as Customer;
    const nullableBuyukbas = {
      ...sampleBuyukbas[0],
      type: null,
      special: null,
      color_of_earring: null,
      color_of_animal: null,
      spray_paint_color: null,
      from_whom: null,
      group_category: null,
      note: null,
    } as unknown as BuyukbasHayvan;
    const nullableHissedar = {
      ...sampleHissedarlar[0],
      whose: null,
      phone_number: null,
      payment_method: null,
      payment_status: null,
      address: null,
      note: null,
    } as unknown as BuyukbasHissedar;
    const nullableHistory: HistoryEntry = { ...sampleHistory[0], random_id: null };

    const payload = buildBackupPayload({
      scope: 2025,
      includeHistory: true,
      exportedAt: "2026-05-01T12:00:00.000Z",
      sezon: [nullableSeason],
      kurbanlik_hesap: [nullableCustomer],
      buyukbas_hayvan: [nullableBuyukbas],
      buyukbas_hissedar: [nullableHissedar],
      kurbanlik_hesap_history: [nullableHistory],
    });

    const sql = generateBackupSql(payload);

    expect(sql).toContain(
      "VALUES (2025, '2025 Kurban Sezonu', 'acik', false, NULL, '2025-01-01T00:00:00.000Z', '2025-06-15T18:30:00.000Z')"
    );
    expect(sql).toContain(
      "VALUES (2025, 'abc1234567', '102', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)"
    );
    expect(sql).toContain(
      "VALUES (2025, 'B-1', 7, 140000, 20000, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, '2025-05-01T10:00:00.000Z')"
    );
    expect(sql).toContain(
      "VALUES ('11111111-1111-4111-8111-111111111111', 2025, 'B-1', NULL, NULL, 2, 40000, 10000, NULL, NULL, NULL, NULL, '2025-05-02T12:00:00.000Z')"
    );
    expect(sql).toContain(
      "VALUES ('22222222-2222-4222-8222-222222222222', 2025, '102', NULL, "
    );
  });

  it("produces valid empty SQL transaction when all tables are empty", () => {
    const payload = buildBackupPayload({
      scope: "all",
      includeHistory: true,
      exportedAt: "2026-05-01T12:00:00.000Z",
      sezon: [],
      kurbanlik_hesap: [],
      buyukbas_hayvan: [],
      buyukbas_hissedar: [],
      kurbanlik_hesap_history: [],
    });

    const sql = generateBackupSql(payload);
    expect(sql).toContain("BEGIN;");
    expect(sql).toContain("COMMIT;");
    expect(sql).not.toContain("INSERT INTO");
    expect(sql).not.toContain("DISABLE TRIGGER");
  });
});

describe("generateBackupExcelBuffer", () => {
  it("produces a readable XLSX workbook with all expected sheets when includeHistory is true", () => {
    const payload = buildBackupPayload({
      scope: "all",
      includeHistory: true,
      exportedAt: "2026-05-01T12:00:00.000Z",
      sezon: sampleSeasons,
      kurbanlik_hesap: sampleCustomers,
      buyukbas_hayvan: sampleBuyukbas,
      buyukbas_hissedar: sampleHissedarlar,
      kurbanlik_hesap_history: sampleHistory,
    });

    const buffer = generateBackupExcelBuffer(payload);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(0);

    const workbook = XLSX.read(buffer, { type: "buffer" });
    expect(workbook.SheetNames).toEqual([
      "Ozet Dogrulama",
      "Sezonlar",
      "Kucukbas",
      "Buyukbas Hayvan",
      "Buyukbas Hissedar",
      "Degisiklik Gecmisi",
    ]);

    const summaryRows = XLSX.utils.sheet_to_json<unknown[]>(
      workbook.Sheets["Ozet Dogrulama"],
      { header: 1 }
    );
    expect(summaryRows.some((r) => r[0] === "Küçükbaş Toplam Anlaşılan Tutar" && r[1] === 52000)).toBe(
      true
    );
    expect(summaryRows.some((r) => r[0] === "Büyükbaş Toplam Hayvan Fiyatı" && r[1] === 140000)).toBe(
      true
    );

    const kucukbasRows = XLSX.utils.sheet_to_json<unknown[]>(
      workbook.Sheets["Kucukbas"],
      { header: 1 }
    );
    expect(kucukbasRows).toHaveLength(3); // 1 header + 2 rows
  });

  it("omits Degisiklik Gecmisi sheet when includeHistory is false", () => {
    const payload = buildBackupPayload({
      scope: "all",
      includeHistory: false,
      exportedAt: "2026-05-01T12:00:00.000Z",
      sezon: sampleSeasons,
      kurbanlik_hesap: sampleCustomers,
      buyukbas_hayvan: sampleBuyukbas,
      buyukbas_hissedar: sampleHissedarlar,
      kurbanlik_hesap_history: sampleHistory,
    });

    const buffer = generateBackupExcelBuffer(payload);
    const workbook = XLSX.read(buffer, { type: "buffer" });

    expect(workbook.SheetNames).toEqual([
      "Ozet Dogrulama",
      "Sezonlar",
      "Kucukbas",
      "Buyukbas Hayvan",
      "Buyukbas Hissedar",
    ]);
    expect(workbook.SheetNames).not.toContain("Degisiklik Gecmisi");
  });

  it("handles completely empty tables cleanly in XLSX export", () => {
    const payload = buildBackupPayload({
      scope: "all",
      includeHistory: true,
      exportedAt: "2026-05-01T12:00:00.000Z",
      sezon: [],
      kurbanlik_hesap: [],
      buyukbas_hayvan: [],
      buyukbas_hissedar: [],
      kurbanlik_hesap_history: [],
    });

    const buffer = generateBackupExcelBuffer(payload);
    const workbook = XLSX.read(buffer, { type: "buffer" });

    expect(workbook.SheetNames).toHaveLength(6);
    const kucukbasRows = XLSX.utils.sheet_to_json<unknown[]>(
      workbook.Sheets["Kucukbas"],
      { header: 1 }
    );
    expect(kucukbasRows).toHaveLength(1); // Header row only
  });
});
