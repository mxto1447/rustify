import React from "react";
import { Keyboard, X } from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<[string, string]> = [
  ["Espacio", "Reproducir / Pausar"],
  ["Ctrl P", "Paleta de comandos rápida"],
  ["Ctrl K / /", "Buscar canciones"],
  ["Ctrl → / ←", "Pista siguiente / anterior"],
  ["Shift → / ←", "Avanzar / retroceder 10 s"],
  ["M", "Silenciar / reactivar audio"],
  ["F", "Pantalla completa Apple Music"],
  ["L", "Letras sincronizadas"],
  ["Q", "Cola de reproducción"],
  ["W", "Fondos Wallpaper Engine"],
  ["Z", "Modo Zen minimalista"],
  ["Alt 1..6", "Cambiar entre vistas principales"],
  ["?", "Abrir esta guía de atajos"],
];

export const ShortcutsModal: React.FC<Props> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="glass-modal shortcuts-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ytm-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="ytm-modal-icon">
              <Keyboard size={18} />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Atajos de teclado</h3>
              <p style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginTop: 2 }}>
                Navega y controla Rustify sin soltar el teclado
              </p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Cerrar">
            <X size={16} />
          </button>
        </div>

        <div className="shortcuts-grid">
          {SHORTCUTS.map(([keys, desc]) => (
            <div key={keys} className="shortcut-row">
              <span className="kbd-hint">{keys}</span>
              <span className="shortcut-desc">{desc}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
