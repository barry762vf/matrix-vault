import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  error: Error | null;
}

export class WorkspaceErrorBoundary extends React.Component<
  { children: React.ReactNode; resetKey?: string; onReset?: () => void },
  State
> {
  public state: State = { error: null };

  public static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  public componentDidUpdate(prevProps: { resetKey?: string }): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  public render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="mv-glass max-w-md w-full p-6 text-center space-y-3">
            <AlertTriangle size={28} className="mx-auto text-amber-400" />
            <div className="mv-font-display text-base font-bold text-white">
              Workspace Recovered
            </div>
            <div className="text-xs text-[var(--mv-text-muted)] font-mono break-words">
              {this.state.error.message || 'Unexpected render error'}
            </div>
            <button
              type="button"
              className="mv-btn mv-btn-primary mx-auto"
              onClick={() => {
                this.setState({ error: null });
                this.props.onReset?.();
              }}
            >
              <RotateCcw size={13} /> Reload View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
