"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  Info,
  Loader2,
  type LucideIcon,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type BackupFormat = "sql" | "json" | "xlsx";
export type BackupScope = "all" | number;

interface BackupFormatOption {
  format: BackupFormat;
  title: string;
  extension: string;
  description: string;
  icon: LucideIcon;
  accentClass: string;
}

const BACKUP_FORMATS: readonly BackupFormatOption[] = [
  {
    format: "sql",
    title: "SQL Yedeği",
    extension: ".sql",
    description: "Yeni veritabanına / Supabase'e doğrudan aktarım için",
    icon: FileCode2,
    accentClass: "text-primary bg-primary/15 border-primary/25",
  },
  {
    format: "json",
    title: "JSON Yedeği",
    extension: ".json",
    description: "Kayıpsız tam ham veri arşivi",
    icon: FileJson,
    accentClass: "text-amber-600 dark:text-amber-400 bg-amber-500/15 border-amber-500/25",
  },
  {
    format: "xlsx",
    title: "Excel Yedeği",
    extension: ".xlsx",
    description: "Tüm tablolar ve doğrulama özeti",
    icon: FileSpreadsheet,
    accentClass: "text-green bg-green/15 border-green/25",
  },
];

interface BackupErrorState {
  message: string;
  isAuthError: boolean;
}

function extractFilenameFromDisposition(
  contentDisposition: string | null,
  fallback: string
): string {
  if (!contentDisposition) return fallback;

  const utf8Match = contentDisposition.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ""));
      if (decoded) return decoded;
    } catch {
      // Hatalı UTF-8 kodlamasında standart filename eşleşmesine devam et
    }
  }

  const quotedMatch = contentDisposition.match(/filename\s*=\s*"([^"]+)"/i);
  if (quotedMatch?.[1]?.trim()) {
    return quotedMatch[1].trim();
  }

  const plainMatch = contentDisposition.match(/filename\s*=\s*([^;\r\n]+)/i);
  if (plainMatch?.[1]?.trim()) {
    return plainMatch[1].trim().replace(/^["']|["']$/g, "");
  }

  return fallback;
}

function buildFallbackFilename(yil: BackupScope, format: BackupFormat): string {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const scopeLabel = yil === "all" ? "tum-sezonlar" : `${yil}`;
  return `kurban-yedek-${scopeLabel}-${dateStamp}.${format}`;
}

function useBackupDownload(yil: BackupScope) {
  const [includeHistory, setIncludeHistory] = useState<boolean>(true);
  const [downloadingFormat, setDownloadingFormat] = useState<BackupFormat | null>(null);
  const [successMessage, setSuccessMessage] = useState<string>("");
  const [errorState, setErrorState] = useState<BackupErrorState | null>(null);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSuccessTimer = useCallback(() => {
    if (successTimerRef.current) {
      clearTimeout(successTimerRef.current);
      successTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearSuccessTimer, [clearSuccessTimer]);

  const resetStatus = useCallback(() => {
    clearSuccessTimer();
    setSuccessMessage("");
    setErrorState(null);
  }, [clearSuccessTimer]);

  const downloadBackup = useCallback(
    async (format: BackupFormat) => {
      clearSuccessTimer();
      setDownloadingFormat(format);
      setSuccessMessage("");
      setErrorState(null);

      try {
        const params = new URLSearchParams({
          format,
          yil: String(yil),
          includeHistory: String(includeHistory),
        });

        const response = await fetch(`/api/backup?${params.toString()}`, {
          method: "GET",
          credentials: "same-origin",
        });

        if (!response.ok) {
          let serverError = "";
          try {
            const payload = (await response.json()) as { error?: unknown };
            if (typeof payload?.error === "string") {
              serverError = payload.error;
            }
          } catch {
            // Yanıt JSON değilse varsayılan hata mesajına düş
          }

          if (response.status === 401) {
            setErrorState({
              message:
                serverError ||
                "Oturumunuz sona ermiş olabilir. Yedek alabilmek için lütfen tekrar giriş yapın.",
              isAuthError: true,
            });
            return;
          }

          setErrorState({
            message:
              serverError ||
              "Yedekleme dosyası oluşturulurken bir hata oluştu. Lütfen tekrar deneyin.",
            isAuthError: false,
          });
          return;
        }

        const contentType = (response.headers.get("Content-Type") ?? "").toLowerCase();
        if (response.redirected || contentType.includes("text/html")) {
          setErrorState({
            message:
              "Oturumunuz sona ermiş olabilir. Yedek alabilmek için lütfen tekrar giriş yapın.",
            isAuthError: true,
          });
          return;
        }

        const fallbackName = buildFallbackFilename(yil, format);
        const filename = extractFilenameFromDisposition(
          response.headers.get("Content-Disposition"),
          fallbackName
        );

        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

        setSuccessMessage(`${filename} başarıyla indirildi.`);
        successTimerRef.current = setTimeout(() => {
          setSuccessMessage("");
        }, 6000);
      } catch (err: unknown) {
        setErrorState({
          message:
            err instanceof Error
              ? err.message
              : "Yedek dosyası indirilirken ağ hatası oluştu.",
          isAuthError: false,
        });
      } finally {
        setDownloadingFormat(null);
      }
    },
    [clearSuccessTimer, includeHistory, yil]
  );

  return {
    includeHistory,
    setIncludeHistory,
    downloadingFormat,
    successMessage,
    errorState,
    downloadBackup,
    resetStatus,
  };
}

interface HistoryIncludeToggleProps {
  id: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}

function HistoryIncludeToggle({
  id,
  checked,
  disabled,
  onChange,
}: HistoryIncludeToggleProps) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "inline-flex items-center gap-2.5 text-sm text-foreground select-none",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
      )}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 rounded border-border text-primary focus:ring-2 focus:ring-ring accent-primary"
      />
      <span>Değişiklik geçmişini (history) dahil et</span>
    </label>
  );
}

interface BackupFormatButtonsProps {
  downloadingFormat: BackupFormat | null;
  onSelectFormat: (format: BackupFormat) => void;
  layout?: "grid" | "stack";
}

function BackupFormatButtons({
  downloadingFormat,
  onSelectFormat,
  layout = "grid",
}: BackupFormatButtonsProps) {
  const isBusy = downloadingFormat !== null;

  return (
    <div
      className={cn(
        "grid gap-3",
        layout === "grid" ? "grid-cols-1 md:grid-cols-3" : "grid-cols-1"
      )}
    >
      {BACKUP_FORMATS.map((item) => {
        const Icon = item.icon;
        const isLoading = downloadingFormat === item.format;

        return (
          <button
            key={item.format}
            type="button"
            onClick={() => onSelectFormat(item.format)}
            disabled={isBusy}
            aria-busy={isLoading}
            className={cn(
              "group flex items-start justify-between gap-3 rounded-xl border border-border bg-muted/25 p-3.5 text-left transition-all",
              "hover:border-primary/50 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              "disabled:pointer-events-none disabled:opacity-60",
              isLoading && "border-primary/60 bg-primary/5"
            )}
          >
            <div className="flex items-start gap-3 min-w-0">
              <div
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border",
                  item.accentClass
                )}
              >
                {isLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Icon className="h-4 w-4" />
                )}
              </div>

              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-semibold text-foreground">
                    {item.title}
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                    {item.extension}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground leading-snug">
                  {isLoading ? "Yedek hazırlanıyor..." : item.description}
                </p>
              </div>
            </div>

            <Download
              className={cn(
                "h-4 w-4 shrink-0 mt-1 text-muted-foreground transition-transform",
                "group-hover:text-primary group-hover:translate-y-0.5",
                isLoading && "opacity-0"
              )}
            />
          </button>
        );
      })}
    </div>
  );
}

interface BackupStatusAlertsProps {
  successMessage: string;
  errorState: BackupErrorState | null;
}

function BackupStatusAlerts({ successMessage, errorState }: BackupStatusAlertsProps) {
  if (!successMessage && !errorState) return null;

  return (
    <div className="space-y-2">
      {successMessage && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-green/30 bg-green/10 px-3.5 py-2.5 text-sm font-medium text-green"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {errorState && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
        >
          <div className="flex items-start sm:items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 sm:mt-0" />
            <span>{errorState.message}</span>
          </div>
          {errorState.isAuthError && (
            <Link
              href="/login"
              className="inline-flex shrink-0 items-center justify-center rounded-lg border border-destructive/40 bg-card px-3 py-1 text-xs font-semibold text-destructive hover:bg-destructive hover:text-destructive-foreground transition-colors"
            >
              Tekrar Giriş Yap
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

export function DatabaseBackupPanel() {
  const {
    includeHistory,
    setIncludeHistory,
    downloadingFormat,
    successMessage,
    errorState,
    downloadBackup,
  } = useBackupDownload("all");

  return (
    <Card className="rounded-2xl border-border/90 shadow-sm">
      <CardHeader className="pb-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary border border-primary/25">
              <Database className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <CardTitle className="text-base sm:text-lg font-bold text-foreground">
                Veritabanı Yedekleme (Tüm Sezonlar)
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm leading-relaxed">
                Başka bir veritabanına güvenle geçebilmeniz için tüm ham tablolar (
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                  sezon
                </code>
                ,{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                  kurbanlık_hesap
                </code>
                ,{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                  buyukbas_hayvan
                </code>
                ,{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                  buyukbas_hissedar
                </code>{" "}
                ve isteğe bağlı{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                  kurbanlik_hesap_history
                </code>
                ) eksiksiz dışa aktarılır.
              </CardDescription>
            </div>
          </div>
        </div>

        <div className="mt-2 flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-primary" />
          <span>
            İstatistik ve analiz ekranları bu ham tablolardan otomatik olarak hesaplandığı için
            tam veri yedeği taşıma sırasında hiçbir hesaplama kaybı yaşatmaz.
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <HistoryIncludeToggle
            id="backup-include-history-all"
            checked={includeHistory}
            disabled={downloadingFormat !== null}
            onChange={setIncludeHistory}
          />
          <span className="text-xs text-muted-foreground">
            Kapsam: <strong className="text-foreground">Tüm yıllar ve sezonlar</strong>
          </span>
        </div>

        <BackupFormatButtons
          downloadingFormat={downloadingFormat}
          onSelectFormat={downloadBackup}
          layout="grid"
        />

        <BackupStatusAlerts successMessage={successMessage} errorState={errorState} />
      </CardContent>
    </Card>
  );
}

interface SeasonBackupDialogProps {
  season: { yil: number; ad?: string | null } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SeasonBackupDialog({
  season,
  open,
  onOpenChange,
}: SeasonBackupDialogProps) {
  const {
    includeHistory,
    setIncludeHistory,
    downloadingFormat,
    successMessage,
    errorState,
    downloadBackup,
    resetStatus,
  } = useBackupDownload(season?.yil ?? "all");

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && downloadingFormat !== null) {
      return;
    }
    resetStatus();
    onOpenChange(nextOpen);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Download className="h-5 w-5 text-primary" />
            {season ? `${season.yil} Sezonu Yedeği` : "Sezon Yedeği"}
          </DialogTitle>
          <DialogDescription>
            {season
              ? `${season.ad || `${season.yil} Kurban Sezonu`} verilerini (${season.yil}) seçtiğiniz formatta dışa aktarın.`
              : "Seçili sezona ait ham verileri dışa aktarın."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-1">
          <HistoryIncludeToggle
            id="backup-include-history-season"
            checked={includeHistory}
            disabled={downloadingFormat !== null}
            onChange={setIncludeHistory}
          />

          <BackupFormatButtons
            downloadingFormat={downloadingFormat}
            onSelectFormat={downloadBackup}
            layout="stack"
          />

          <BackupStatusAlerts successMessage={successMessage} errorState={errorState} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
