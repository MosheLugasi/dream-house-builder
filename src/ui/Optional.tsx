import { Component, type ReactNode } from 'react';

/** Something the screen can do without (a panel that is loaded on first use): when it fails, only it is missing. */
export class Optional extends Component<{ children: ReactNode; onFail?: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.warn('a panel is not available', error);
    this.props.onFail?.();
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
