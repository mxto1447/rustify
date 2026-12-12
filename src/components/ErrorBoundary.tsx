import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface Props {
  children: React.ReactNode;
  scope?: string;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || "Error inesperado al renderizar la vista.",
    };
  }

  componentDidCatch(error: Error): void {
    console.error(`[ErrorBoundary:${this.props.scope ?? "root"}]`, error);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, message: "" });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="error-boundary-card glass-panel">
        <div className="error-boundary-icon">
          <AlertTriangle size={26} />
        </div>
        <h3>Algo salió mal{this.props.scope ? ` en ${this.props.scope}` : ""}</h3>
        <p>{this.state.message}</p>
        <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
          <button type="button" className="glass-btn primary" onClick={this.handleRetry}>
            <RotateCcw size={14} />
            Reintentar vista
          </button>
          <button
            type="button"
            className="glass-btn"
            onClick={() => window.location.reload()}
          >
            Recargar app
          </button>
        </div>
      </div>
    );
  }
}
