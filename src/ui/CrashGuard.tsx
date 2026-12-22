import { Component, type ReactNode } from 'react';
import { exportProjectFile, saveProject } from '../io/storage';
import { emptyProject } from '../model/defaults';
import { newProject, useStore } from '../store/store';

/**
 * When drawing the screen fails, React takes everything away and leaves a white page – on every visit, if the
 * open project is the cause. This shows what can be done instead: try again, keep the project as a file, or go
 * on with another project (this one stays in the list).
 */
export class CrashGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  private leave = (kind: 'empty' | 'sample'): void => {
    try {
      newProject(kind);
      useStore.setState({ mode: 'plan' });
      saveProject(useStore.getState().project);
    } catch {
      saveProject(emptyProject());
    }
    this.setState({ failed: false });
  };

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="crash-guard" role="alert">
        <h1>🛠️ אופס, משהו השתבש</h1>
        <p>הפרויקט שלכם שמור. אפשר לנסות שוב, ואם זה חוזר – לשמור אותו לקובץ ולהמשיך בפרויקט אחר.</p>
        <div className="row">
          <button className="btn primary" onClick={() => location.reload()}>
            🔄 לנסות שוב
          </button>
          <button className="btn" onClick={() => exportProjectFile(useStore.getState().project)}>
            💾 גיבוי לקובץ
          </button>
          <button className="btn" onClick={() => this.leave('sample')}>
            🏘️ שכונה לדוגמה
          </button>
          <button className="btn" onClick={() => this.leave('empty')}>
            ✏️ פרויקט חדש
          </button>
        </div>
      </div>
    );
  }
}
