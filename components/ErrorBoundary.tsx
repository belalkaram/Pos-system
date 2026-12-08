import React from 'react';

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
      <div className="flex flex-col items-center justify-center text-center gap-4 p-6 font-cairo" role="alert">
        <div className="text-3xl">⚠️</div>
        <h3 className="text-xl font-black text-textPrimary">حدث خطأ في هذه الصفحة</h3>
        <p className="text-secondary text-sm max-w-md break-words">{this.state.error.message}</p>
        <button onClick={() => this.setState({ error: null })} className="bg-primary text-background px-6 py-2.5 rounded-2xl font-black text-sm">
          إعادة المحاولة
        </button>
      </div>
    );
  }
}
