import React from 'react';
import { reloadForChunkError } from '../utils/chunkReload';
import { EmptyState } from './ui/Atoms';
import { useLanguageCode } from '../context/LanguageContext';

interface Props { children: React.ReactNode; resetKey?: string }
interface State { error: Error | null }

const ErrorFallback: React.FC<{ error: Error; onRetry: () => void }> = ({ error, onRetry }) => {
  const language = useLanguageCode();
  return (
    <div className="bg-surface rounded-3xl border border-cardAccent m-4 font-cairo">
      <EmptyState
        variant="error"
        title={language === 'ar' ? 'حدث خطأ في هذه الصفحة' : 'An error occurred on this page'}
        description={error.message || (language === 'ar' ? 'حدث خطأ غير متوقع أثناء عرض البيانات' : 'An unexpected error occurred while displaying data')}
        actionLabel={language === 'ar' ? 'إعادة المحاولة' : 'Retry'}
        onAction={onRetry}
      />
    </div>
  );
};

/** Keeps one broken page from blanking the whole app; resets when the route changes. */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State { return { error }; }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Page crashed:', error, info.componentStack);
    reloadForChunkError(error); // stale tab after a deploy: fetch the new version once
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <ErrorFallback error={this.state.error} onRetry={() => this.setState({ error: null })} />;
  }
}
