import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'هەڵەیەکی چاوەڕواننەکراو ڕوویدا.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="min-h-[100dvh] bg-[#F8FAFC] flex items-center justify-center p-6"
          dir="rtl"
        >
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-red-50 text-[#7F1D1D] flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold text-slate-900">کێشەیەک لە ئەپەکەدا ڕوویدا</h1>
              <p className="text-sm text-slate-600 leading-relaxed">{this.state.message}</p>
            </div>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#7F1D1D] hover:bg-[#681616] text-white text-sm font-medium rounded-lg transition-colors min-h-[44px]"
            >
              <RefreshCw className="w-4 h-4" />
              <span>دووبارە بارکردنەوە</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
