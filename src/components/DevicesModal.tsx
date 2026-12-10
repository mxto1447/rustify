import React from "react";
import { Laptop, MonitorSpeaker, RefreshCw, Smartphone, Speaker, X } from "lucide-react";
import type { ConnectDevice } from "../types";

interface Props {
  open: boolean;
  devices: ConnectDevice[];
  loading: boolean;
  spotifyConnected: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onTransfer: (deviceId: string) => void;
}

export const DevicesModal: React.FC<Props> = ({
  open,
  devices,
  loading,
  spotifyConnected,
  onClose,
  onRefresh,
  onTransfer,
}) => {
  if (!open) return null;

  const iconFor = (t: string) => {
    const low = t.toLowerCase();
    if (low.includes("phone")) return <Smartphone size={18} />;
    if (low.includes("speaker")) return <Speaker size={18} />;
    if (low.includes("computer")) return <Laptop size={18} />;
    return <MonitorSpeaker size={18} />;
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 16,
          }}
        >
          <div>
            <div className="view-eyebrow">Spotify Connect</div>
            <h3 style={{ fontFamily: "var(--font-display)", fontSize: 20, fontWeight: 700 }}>
              Dispositivos disponibles
            </h3>
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            <button type="button" className="icon-btn" onClick={onRefresh} title="Buscar dispositivos">
              <RefreshCw size={15} />
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="Cerrar">
              <X size={16} />
            </button>
          </div>
        </div>

        {!spotifyConnected ? (
          <p style={{ fontSize: 13.5, color: "var(--ink-secondary)", lineHeight: 1.55 }}>
            Para transferir la reproducción entre dispositivos Spotify Connect (PC, móvil, altavoces), conecta tu cuenta en la pestaña Ajustes.
          </p>
        ) : loading ? (
          <p style={{ fontSize: 13.5, color: "var(--ink-secondary)" }}>
            Buscando dispositivos en tu red...
          </p>
        ) : devices.length === 0 ? (
          <p style={{ fontSize: 13.5, color: "var(--ink-secondary)", lineHeight: 1.55 }}>
            No hay dispositivos activos detectados. Abre Spotify en tu PC o móvil y pulsa actualizar.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {devices.map((d) => (
              <button
                key={d.id}
                type="button"
                className="glass-panel"
                style={{
                  padding: "13px 16px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  borderColor: d.is_active ? "var(--accent)" : undefined,
                  background: d.is_active ? "var(--accent-soft)" : undefined,
                  textAlign: "left",
                }}
                onClick={() => onTransfer(d.id)}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <span style={{ color: d.is_active ? "var(--accent)" : "var(--ink-secondary)" }}>
                    {iconFor(d.device_type)}
                  </span>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{d.name}</div>
                    <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                      {d.device_type} · Volumen {d.volume_percent}%
                    </div>
                  </div>
                </div>
                {d.is_active && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      color: "var(--accent)",
                      textTransform: "uppercase",
                    }}
                  >
                    Activo
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
