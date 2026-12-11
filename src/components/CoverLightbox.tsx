import React, { useState } from "react";
import { Check, Copy, X } from "lucide-react";

interface Props {
  open: boolean;
  imageUrl: string | null;
  title: string;
  subtitle: string;
  onClose: () => void;
}

export const CoverLightbox: React.FC<Props> = ({
  open,
  imageUrl,
  title,
  subtitle,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  if (!open || !imageUrl) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(imageUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="cover-lightbox-backdrop" onClick={onClose}>
      <div className="cover-lightbox-card" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="cover-lightbox-close"
          onClick={onClose}
          title="Cerrar (Esc)"
        >
          <X size={18} />
        </button>
        <img src={imageUrl} alt={title} className="cover-lightbox-img" />
        <div className="cover-lightbox-footer">
          <div style={{ minWidth: 0 }}>
            <div className="cover-lightbox-title">{title}</div>
            <div className="cover-lightbox-sub">{subtitle}</div>
          </div>
          <button
            type="button"
            className="glass-btn primary"
            onClick={() => void handleCopy()}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? "Copiado" : "Copiar URL"}
          </button>
        </div>
      </div>
    </div>
  );
};
