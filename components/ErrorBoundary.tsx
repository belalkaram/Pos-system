import React from 'react';
import { EmptyState } from './ui/Atoms';

interface Props { children: React.ReactNode; resetKey?: string }
interface State { error: Error | null }

/** Keeps one broken page from blanking the whole app; resets when the route changes. */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State { return { error }; }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Page crashed:', error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
        <div className="bg-surface rounded-3xl border border-cardAccent m-4 font-cairo">
          <EmptyState
            variant="error"
            title="حدث خطأ في هذه الصفحة"
            description={this.state.error.message || 'حدث خطأ غير متوقع أثناء عرض البيانات'}
            actionLabel="إعادة المحاولة"
            onAction={() => this.setState({ error: null })}
          />
        </div>
        );
  }
}
