import React, { useMemo } from "react";
import QRCode from "qrcode";

interface Props {
  value: string;
  size?: number;
  fgColor?: string;
  bgColor?: string;
  className?: string;
}

export const QrCodeSvg: React.FC<Props> = ({
  value,
  size = 176,
  fgColor = "#07090f",
  bgColor = "#f5f7fc",
  className,
}) => {
  const { modulesCount, cells } = useMemo(() => {
    if (!value) return { modulesCount: 0, cells: [] as boolean[] };
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
      const count = qr.modules.size;
      const arr = Array.from(qr.modules.data, (v) => Boolean(v));
      return { modulesCount: count, cells: arr };
    } catch {
      return { modulesCount: 0, cells: [] as boolean[] };
    }
  }, [value]);

  if (!modulesCount) return null;

  const pad = 2;
  const viewSize = modulesCount + pad * 2;
  const rects: React.ReactNode[] = [];
  for (let y = 0; y < modulesCount; y++) {
    for (let x = 0; x < modulesCount; x++) {
      if (cells[y * modulesCount + x]) {
        rects.push(
          <rect
            key={`${x}-${y}`}
            x={x + pad}
            y={y + pad}
            width={1}
            height={1}
            fill={fgColor}
          />
        );
      }
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      shapeRendering="crispEdges"
      className={className}
      role="img"
      aria-label={`QR: ${value}`}
    >
      <rect width={viewSize} height={viewSize} rx={1.5} fill={bgColor} />
      {rects}
    </svg>
  );
};
