import React from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ArrowUpCircle,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { isTauriRuntime } from "../api";
import type { ChangelogEntry, UpdateProgressEvent, UpdateStatusInfo } from "../types";

interface Props {
  updateInfo: UpdateStatusInfo;
  checking: boolean;
  installing: boolean;
  progress: UpdateProgressEvent | null;
  onCheckUpdates: () => void;
  onInstallUpdate: () => void;
}

function formatReleaseDate(iso: string | null): string {
  if (!iso) return "Integrada en esta compilación";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("es-ES", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderReleaseBody(body: string): React.ReactNode {
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const elements: React.ReactNode[] = [];
  let currentBullets: string[] = [];

  const flushBullets = (keyPrefix: string) => {
    if (currentBullets.length === 0) return;
    elements.push(
      <ul key={keyPrefix} className="cl-bullet-list">
        {currentBullets.map((b, idx) => {
          const boldMatch = b.match(/^\*\*(.+?)\*\*\s*(.*)$/);
          return (
            <li key={idx}>
              {boldMatch ? (
                <>
                  <strong>{boldMatch[1]}</strong> {boldMatch[2]}
                </>
              ) : (
                b
              )}
            </li>
          );
        })}
      </ul>
    );
    currentBullets = [];
  };

  lines.forEach((line, idx) => {
    if (line.startsWith("### ")) {
      flushBullets(`ul-${idx}`);
      elements.push(
        <h4 key={`h-${idx}`} className="cl-section-heading">
          {line.slice(4).trim()}
        </h4>
      );
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      currentBullets.push(line.slice(2).trim());
    } else if (
      currentBullets.length > 0 &&
      !line.startsWith("#") &&
      !line.endsWith(".") === false
    ) {
      // Continuation line of previous markdown bullet or standalone paragraph
      if (lines[idx - 1]?.startsWith("- ") || lines[idx - 1]?.startsWith("* ")) {
        currentBullets[currentBullets.length - 1] += ` ${line}`;
      } else {
        flushBullets(`ul-${idx}`);
        elements.push(
          <p key={`p-${idx}`} className="cl-paragraph">
            {line}
          </p>
        );
      }
    } else if (currentBullets.length > 0 && !line.startsWith("#")) {
      currentBullets[currentBullets.length - 1] += ` ${line}`;
    } else {
      flushBullets(`ul-${idx}`);
      elements.push(
        <p key={`p-${idx}`} className="cl-paragraph">
          {line}
        </p>
      );
    }
  });
  flushBullets("ul-end");
  return elements;
}

const ChangelogViewInner: React.FC<Props> = ({
  updateInfo,
  checking,
  installing,
  progress,
  onCheckUpdates,
  onInstallUpdate,
}) => {
  const openExternal = async (url: string) => {
    if (isTauriRuntime()) {
      try {
        await openUrl(url);
        return;
      } catch {
        // fallback
      }
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const sizeLabel = formatBytes(updateInfo.asset_size_bytes);

  return (
    <div className="cl-view">
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Seguimiento de versiones · OTA</div>
          <h2 className="view-title">Novedades y Actualizaciones</h2>
          <p className="view-subtitle">
            Historial de entregas de Rustify y actualización directa desde GitHub Releases sin reinstalar.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            type="button"
            className="glass-btn"
            disabled={checking || installing}
            onClick={onCheckUpdates}
          >
            <RefreshCw size={14} className={checking ? "spin" : ""} />
            {checking ? "Comprobando…" : "Buscar actualizaciones"}
          </button>
          <button
            type="button"
            className="glass-btn"
            onClick={() =>
              void openExternal("https://github.com/mxto1447/rustify/releases")
            }
          >
            <ExternalLink size={14} />
            GitHub Releases
          </button>
        </div>
      </div>

      {/* Live OTA Self-Updater Status Banner */}
      <section
        className={`cl-updater-hero ${updateInfo.update_available ? "has-update" : ""}`}
      >
        <div className="cl-updater-meta">
          <div className="cl-version-stamp">
            <span className="cl-version-tag">v{updateInfo.current_version}</span>
            <span className="cl-channel-pill">Windows x64 · Estable</span>
          </div>

          {updateInfo.update_available && updateInfo.latest_version ? (
            <div className="cl-update-headline">
              <Sparkles size={16} color="var(--accent)" />
              <span>
                Nueva versión <strong>v{updateInfo.latest_version}</strong> lista para aplicar
                {sizeLabel ? ` (${sizeLabel})` : ""} — conserva tu sesión y ajustes.
              </span>
            </div>
          ) : (
            <div className="cl-update-headline">
              <CheckCircle2 size={16} color="#3be477" />
              <span>
                Estás ejecutando la versión más reciente disponible de Rustify.
              </span>
            </div>
          )}
        </div>

        {updateInfo.update_available && updateInfo.latest_version && (
          <button
            type="button"
            className="glass-btn primary cl-install-btn"
            disabled={installing}
            onClick={onInstallUpdate}
          >
            <ArrowUpCircle size={16} />
            {installing
              ? `Actualizando (${progress?.percent ?? 0}%)…`
              : `Actualizar a v${updateInfo.latest_version} ahora`}
          </button>
        )}

        {(installing || progress) && (
          <div className="cl-progress-wrap" role="status">
            <div className="cl-progress-head">
              <span>{progress?.message || "Preparando actualización…"}</span>
              <span>{progress?.percent ?? 0}%</span>
            </div>
            <div className="cl-progress-track">
              <div
                className="cl-progress-fill"
                style={{ width: `${Math.min(100, Math.max(2, progress?.percent ?? 4))}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Editorial Release Ledger */}
      <section className="cl-timeline" aria-label="Historial de cambios">
        {updateInfo.changelog.map((entry: ChangelogEntry) => (
          <article
            key={entry.version}
            className={`cl-entry ${entry.is_current ? "current" : ""}`}
          >
            <div className="cl-entry-rail">
              <span className={`cl-node ${entry.is_current ? "active" : ""}`} />
              <span className="cl-stem" />
            </div>

            <div className="cl-entry-card glass-panel">
              <header className="cl-entry-header">
                <div className="cl-entry-title-group">
                  <span className="cl-entry-ver">v{entry.version}</span>
                  <h3 className="cl-entry-title">{entry.title}</h3>
                  {entry.is_current && (
                    <span className="cl-badge-installed">Instalada</span>
                  )}
                </div>

                <div className="cl-entry-right">
                  <span className="cl-entry-date">
                    {formatReleaseDate(entry.published_at)}
                  </span>
                  {entry.html_url && (
                    <button
                      type="button"
                      className="section-link"
                      onClick={() => void openExternal(entry.html_url!)}
                    >
                      <ExternalLink size={12} />
                      Ver nota
                    </button>
                  )}
                </div>
              </header>

              <div className="cl-entry-body">{renderReleaseBody(entry.body)}</div>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
};

export const ChangelogView = React.memo(ChangelogViewInner);
