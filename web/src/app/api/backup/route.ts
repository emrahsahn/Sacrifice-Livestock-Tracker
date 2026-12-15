import { NextResponse } from "next/server";
import {
  collectBackupData,
  generateBackupExcelBuffer,
  generateBackupSql,
  type BackupFormat,
} from "@/lib/backup";
import { requireSession } from "@/lib/require-session";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const VALID_FORMATS = new Set<BackupFormat>(["sql", "json", "xlsx"]);

function parseFormatParam(raw: string | null): BackupFormat | null {
  if (raw === null || raw === "") return "json";
  if (VALID_FORMATS.has(raw as BackupFormat)) {
    return raw as BackupFormat;
  }
  return null;
}

function parseYilParam(raw: string | null): { ok: true; yil: number | undefined } | { ok: false } {
  if (raw === null || raw === "" || raw === "all") {
    return { ok: true, yil: undefined };
  }
  if (!/^\d{4}$/.test(raw)) {
    return { ok: false };
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2100) {
    return { ok: false };
  }
  return { ok: true, yil: parsed };
}

export async function GET(request: Request) {
  try {
    await requireSession();
  } catch {
    return NextResponse.json({ error: "Oturum geçersiz." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const format = parseFormatParam(searchParams.get("format"));
  if (!format) {
    return NextResponse.json(
      { error: "Geçersiz format parametresi. 'sql', 'json' veya 'xlsx' olmalıdır." },
      { status: 400 }
    );
  }

  const yilResult = parseYilParam(searchParams.get("yil"));
  if (!yilResult.ok) {
    return NextResponse.json(
      { error: "Geçersiz yil parametresi. 'all' veya 2000-2100 arası tam sayı olmalıdır." },
      { status: 400 }
    );
  }

  const includeHistory = searchParams.get("includeHistory") !== "false";

  try {
    const supabase = await createClient();
    const payload = await collectBackupData(supabase, {
      yil: yilResult.yil,
      includeHistory,
    });

    const scopeLabel = yilResult.yil !== undefined ? String(yilResult.yil) : "tum-sezonlar";
    const timestampSlug = payload.metadata.exported_at.slice(0, 19).replace(/[:T]/g, "-");
    const filename = `kurbanlik-yedek-${scopeLabel}-${timestampSlug}.${format}`;

    const baseHeaders = {
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    };

    if (format === "sql") {
      const sql = generateBackupSql(payload);
      return new Response(sql, {
        status: 200,
        headers: {
          ...baseHeaders,
          "Content-Type": "application/sql; charset=utf-8",
        },
      });
    }

    if (format === "xlsx") {
      const buffer = generateBackupExcelBuffer(payload);
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          ...baseHeaders,
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
      });
    }

    return new Response(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Type": "application/json; charset=utf-8",
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Yedekleme sırasında bir hata oluştu.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
