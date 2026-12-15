import React, { useEffect, useState } from "react";
import {
  Check,
  Copy,
  ListPlus,
  Music2,
  Pause,
  Play,
  Radio,
  Search,
  SkipBack,
  SkipForward,
  Smartphone,
  ThumbsUp,
  UserMinus,
  Users,
} from "lucide-react";
import { api } from "../api";
import type { JamPermissions, JamStateSnapshot, TrackInfo } from "../types";
import { QrCodeSvg } from "./QrCodeSvg";

interface Props {
  hostDisplayName: string;
  jamStatus: JamStateSnapshot;
  onStatusChange: (snap: JamStateSnapshot) => void;
  onShowToast: (msg: string) => void;
}

const REACTION_EMOJIS = ["🔥", "❤️", "🎵", "🙌", "😮"];

export const JamView: React.FC<Props> = ({
  hostDisplayName,
  jamStatus,
  onStatusChange,
  onShowToast,
}) => {
  const [tab, setTab] = useState<"host" | "guest">("host");
  const [hostNameInput, setHostNameInput] = useState(hostDisplayName || "Rustify Host");
  const [busy, setBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Desktop Guest state
  const [guestHostUrl, setGuestHostUrl] = useState("http://192.168.1.10:14280");
  const [guestCode, setGuestCode] = useState("");
  const [guestNick, setGuestNick] = useState("Invitado Desktop");
  const [guestId, setGuestId] = useState("");
  const [guestConnected, setGuestConnected] = useState(false);
  const [guestState, setGuestState] = useState<JamStateSnapshot | null>(null);
  const [guestQuery, setGuestQuery] = useState("");
  const [guestResults, setGuestResults] = useState<TrackInfo[]>([]);
  const [guestSearching, setGuestSearching] = useState(false);

  useEffect(() => {
    if (!jamStatus.active) return;
    const id = window.setInterval(() => {
      void api.jamGetStatus().then(onStatusChange).catch(() => {});
    }, 2500);
    return () => window.clearInterval(id);
  }, [jamStatus.active, onStatusChange]);

  useEffect(() => {
    if (!guestConnected || !guestId || !guestCode || !guestHostUrl) return;
    const id = window.setInterval(() => {
      void api
        .jamPollRemote(guestHostUrl, guestCode, guestId)
        .then(setGuestState)
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(id);
  }, [guestConnected, guestId, guestCode, guestHostUrl]);

  const handleToggleHost = async () => {
    setBusy(true);
    try {
      if (jamStatus.active) {
        const snap = await api.jamStopHost();
        onStatusChange(snap);
        onShowToast("Sala Jam cerrada");
      } else {
        const snap = await api.jamStartHost(hostNameInput, jamStatus.permissions);
        onStatusChange(snap);
        onShowToast(`Sala Jam abierta (${snap.room_code})`);
      }
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePerm = async (key: keyof JamPermissions) => {
    const next: JamPermissions = {
      ...jamStatus.permissions,
      [key]: !jamStatus.permissions[key],
    };
    try {
      const snap = await api.jamUpdatePermissions(next);
      onStatusChange(snap);
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const handleJoinGuest = async () => {
    setBusy(true);
    try {
      const res = await api.jamJoinRemote(guestHostUrl, guestCode, guestNick);
      setGuestId(res.guest_id);
      setGuestState(res.state);
      setGuestConnected(true);
      onShowToast(`Conectado al Jam de ${res.state.host_name}`);
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleGuestSearch = async () => {
    const q = guestQuery.trim();
    if (!q) return;
    setGuestSearching(true);
    try {
      const res = await api.ytmSearch(q);
      setGuestResults(res.tracks.slice(0, 10));
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setGuestSearching(false);
    }
  };

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Social & Control Remoto LAN</div>
          <h2 className="view-title">Jam Colaborativo y Móvil (QR)</h2>
          <p className="view-subtitle">
            Crea una sala en tu Wi-Fi para controlar Rustify desde el teléfono, votar saltos, añadir temas y enviar reacciones en vivo.
          </p>
        </div>
      </div>

      <div className="pill-tabs" style={{ marginBottom: 18 }}>
        <button
          type="button"
          className={`pill-tab ${tab === "host" ? "active" : ""}`}
          onClick={() => setTab("host")}
        >
          <Radio size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Crear Sala (Host)
        </button>
        <button
          type="button"
          className={`pill-tab ${tab === "guest" ? "active" : ""}`}
          onClick={() => setTab("guest")}
        >
          <Users size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Unirse a un Jam (Invitado)
        </button>
      </div>

      {tab === "host" ? (
        !jamStatus.active ? (
          <div className="glass-panel" style={{ maxWidth: 620, display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Smartphone size={20} color="var(--accent)" />
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Abrir Sala Jam en Red Local</div>
                <div style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
                  Tus amigos o tu teléfono en el mismo Wi-Fi podrán escanear el QR sin instalar nada.
                </div>
              </div>
            </div>
            <input
              type="text"
              className="text-input"
              value={hostNameInput}
              onChange={(e) => setHostNameInput(e.target.value)}
              placeholder="Nombre visible del host..."
            />
            <button
              type="button"
              className="glass-btn primary"
              style={{ alignSelf: "flex-start" }}
              disabled={busy}
              onClick={() => void handleToggleHost()}
            >
              <Radio size={14} />
              {busy ? "Iniciando sala..." : "Iniciar Sala Jam + Control Móvil"}
            </button>
          </div>
        ) : (
          <div className="jam-grid">
            {/* Left column: QR & Room Info */}
            <div className="glass-panel" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, textAlign: "center" }}>
              <div className="jam-qr-box">
                <QrCodeSvg value={jamStatus.join_url} size={184} />
              </div>
              <div className="jam-code-pill">{jamStatus.room_code}</div>
              <div style={{ fontSize: 12, color: "var(--ink-secondary)", lineHeight: 1.45 }}>
                Escanea el código QR desde tu móvil en el mismo Wi-Fi o abre:
                <div style={{ fontFamily: "var(--font-mono)", fontSize: 11.5, color: "var(--ink-primary)", marginTop: 4, wordBreak: "break-all" }}>
                  {jamStatus.lan_url}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, width: "100%" }}>
                <button
                  type="button"
                  className="glass-btn"
                  style={{ flex: 1, justifyContent: "center" }}
                  onClick={async () => {
                    await navigator.clipboard.writeText(jamStatus.join_url);
                    setCopiedUrl(true);
                    window.setTimeout(() => setCopiedUrl(false), 1800);
                  }}
                >
                  {copiedUrl ? <Check size={13} /> : <Copy size={13} />}
                  {copiedUrl ? "Copiada" : "Copiar URL"}
                </button>
                <button
                  type="button"
                  className="glass-btn"
                  style={{ color: "#fca5a5" }}
                  disabled={busy}
                  onClick={() => void handleToggleHost()}
                >
                  Cerrar sala
                </button>
              </div>
            </div>

            {/* Right column: Permissions, Participants, Vote-Skip & Reactions */}
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="glass-panel">
                <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 10 }}>
                  Permisos de la sala
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className={`glass-btn ${jamStatus.permissions.allow_controls ? "primary" : ""}`}
                    onClick={() => void handleTogglePerm("allow_controls")}
                  >
                    Control Play / Volumen: {jamStatus.permissions.allow_controls ? "Sí" : "No"}
                  </button>
                  <button
                    type="button"
                    className={`glass-btn ${jamStatus.permissions.allow_queue ? "primary" : ""}`}
                    onClick={() => void handleTogglePerm("allow_queue")}
                  >
                    Añadir a cola: {jamStatus.permissions.allow_queue ? "Sí" : "No"}
                  </button>
                  <button
                    type="button"
                    className={`glass-btn ${jamStatus.permissions.allow_vote_skip ? "primary" : ""}`}
                    onClick={() => void handleTogglePerm("allow_vote_skip")}
                  >
                    Vote-Skip: {jamStatus.permissions.allow_vote_skip ? "Sí" : "No"}
                  </button>
                </div>
              </div>

              <div className="glass-panel">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                    Participantes conectados ({jamStatus.participants.length})
                  </div>
                  <span style={{ fontSize: 12, color: "var(--accent)", fontFamily: "var(--font-mono)" }}>
                    Vote-Skip: {jamStatus.vote_skip_count}/{jamStatus.vote_skip_required}
                  </span>
                </div>
                {jamStatus.participants.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
                    Esperando invitados... Escanea el QR desde tu móvil o comparte la URL y el código.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {jamStatus.participants.map((p) => (
                      <div
                        key={p.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          padding: "8px 12px",
                          borderRadius: 10,
                          background: "rgba(255,255,255,0.04)",
                        }}
                      >
                        <span style={{ fontSize: 13, fontWeight: 600 }}>{p.name}</span>
                        <button
                          type="button"
                          className="dock-chip danger"
                          onClick={() => {
                            void api.jamKickGuest(p.id).then(onStatusChange);
                          }}
                          title="Expulsar participante"
                        >
                          <UserMinus size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="glass-panel">
                <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 10 }}>
                  Reacciones en vivo
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {REACTION_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className="glass-btn"
                      style={{ fontSize: 18, padding: "6px 14px" }}
                      onClick={() => {
                        void api.jamHostReact(emoji, hostNameInput || "Host").then(onStatusChange);
                      }}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )
      ) : !guestConnected ? (
        <div className="glass-panel" style={{ maxWidth: 520, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Conectarse a la sala de otro Rustify</div>
          <input
            type="text"
            className="text-input"
            value={guestHostUrl}
            onChange={(e) => setGuestHostUrl(e.target.value)}
            placeholder="URL del Host (ej. http://192.168.1.42:14280)"
            style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}
          />
          <input
            type="text"
            className="text-input"
            value={guestCode}
            onChange={(e) => setGuestCode(e.target.value.toUpperCase())}
            placeholder="Código de sala (ej. RUST-AB12)"
            style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}
          />
          <input
            type="text"
            className="text-input"
            value={guestNick}
            onChange={(e) => setGuestNick(e.target.value)}
            placeholder="Tu nombre en la sala"
          />
          <button
            type="button"
            className="glass-btn primary"
            disabled={busy || !guestCode.trim() || !guestHostUrl.trim()}
            onClick={() => void handleJoinGuest()}
          >
            <Users size={14} />
            {busy ? "Conectando..." : "Unirse al Jam"}
          </button>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="glass-panel" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div className="track-art" style={{ width: 56, height: 56 }}>
                {guestState?.now_playing?.track?.cover_url ? (
                  <img src={guestState.now_playing.track.cover_url} alt="" />
                ) : (
                  <Music2 size={22} color="var(--ink-muted)" />
                )}
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>
                  {guestState?.now_playing?.track?.title || "Esperando música del host..."}
                </div>
                <div style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
                  {guestState?.now_playing?.track?.artist || `Host: ${guestState?.host_name || ""}`}
                </div>
                {guestState?.current_lyric && (
                  <div style={{ fontSize: 12, color: "var(--accent)", marginTop: 3 }}>
                    {guestState.current_lyric}
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {guestState?.permissions.allow_controls && (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void api.jamRemoteControl(guestHostUrl, guestCode, guestId, "prev")}
                  >
                    <SkipBack size={16} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    className="play-fab"
                    onClick={() => void api.jamRemoteControl(guestHostUrl, guestCode, guestId, "play_pause")}
                  >
                    {guestState.now_playing?.is_playing ? (
                      <Pause size={16} fill="currentColor" />
                    ) : (
                      <Play size={16} fill="currentColor" style={{ marginLeft: 1 }} />
                    )}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void api.jamRemoteControl(guestHostUrl, guestCode, guestId, "next")}
                  >
                    <SkipForward size={16} fill="currentColor" />
                  </button>
                </>
              )}
              {guestState?.permissions.allow_vote_skip && (
                <button
                  type="button"
                  className="glass-btn"
                  onClick={() => {
                    void api.jamRemoteVoteSkip(guestHostUrl, guestCode, guestId).then((skipped) => {
                      onShowToast(skipped ? "¡Voto completado: pista saltada!" : "Voto registrado");
                    });
                  }}
                >
                  <ThumbsUp size={13} />
                  Saltar ({guestState.vote_skip_count}/{guestState.vote_skip_required})
                </button>
              )}
              <button
                type="button"
                className="glass-btn"
                onClick={() => {
                  setGuestConnected(false);
                  setGuestId("");
                }}
              >
                Salir
              </button>
            </div>
          </div>

          <div className="glass-panel">
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>Enviar reacción al Host</div>
            <div style={{ display: "flex", gap: 8 }}>
              {REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="glass-btn"
                  style={{ fontSize: 18, padding: "6px 14px" }}
                  onClick={() => void api.jamRemoteReact(guestHostUrl, guestCode, guestId, emoji)}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>

          {guestState?.permissions.allow_queue && (
            <div className="glass-panel">
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>
                Sugerir canción para la cola del Host
              </div>
              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                <input
                  type="text"
                  className="text-input"
                  value={guestQuery}
                  onChange={(e) => setGuestQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleGuestSearch();
                  }}
                  placeholder="Buscar en YouTube Music..."
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="glass-btn primary"
                  disabled={guestSearching}
                  onClick={() => void handleGuestSearch()}
                >
                  <Search size={14} />
                  Buscar
                </button>
              </div>
              <div className="track-list">
                {guestResults.map((tr) => (
                  <div key={tr.id} className="track-row">
                    <div className="track-art">
                      {tr.cover_url ? <img src={tr.cover_url} alt="" /> : <Music2 size={15} />}
                    </div>
                    <div className="track-main">
                      <div className="track-name">{tr.title}</div>
                      <div className="track-sub">{tr.artist}</div>
                    </div>
                    <button
                      type="button"
                      className="glass-btn"
                      onClick={() => {
                        void api
                          .jamRemoteQueueAdd(guestHostUrl, guestCode, guestId, tr)
                          .then(() => onShowToast(`Añadida "${tr.title}" a la cola del host`))
                          .catch((e) => onShowToast(String(e)));
                      }}
                    >
                      <ListPlus size={13} />
                      Añadir
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
