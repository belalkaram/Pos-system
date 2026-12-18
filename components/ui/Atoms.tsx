
import React from 'react';
import { NumberInput } from './fields';
import { AlertTriangle, Inbox, LucideIcon, RefreshCw } from 'lucide-react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'outline';
  size?: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
}

export const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  className = '',
  ...props
}) => {
  const baseStyles = 'inline-flex items-center justify-center font-black transition-all active:scale-95 disabled:opacity-50 disabled:pointer-events-none rounded-xl';

  const variants = {
    primary: 'bg-primary text-white glow-primary hover:scale-[1.02]',
    secondary: 'bg-cardAccent text-textPrimary border border-cardAccent hover:bg-background',
    danger: 'bg-red-500 text-white shadow-lg shadow-red-900/20',
    success: 'bg-accentGreen text-white shadow-lg shadow-emerald-900/20',
    outline: 'bg-transparent border border-cardAccent text-secondary hover:text-textPrimary hover:border-primary/50'
  };

  const sizes = {
    sm: 'px-4 py-2 text-xs',
    md: 'px-5 py-3 text-xs',
    lg: 'px-7 py-4 text-base'
  };

  return (
    <button
      className={`${baseStyles} ${variants[variant]} ${sizes[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
};

export const Input: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = ({ className = '', ...props }) => {
  const Field: React.ElementType = props.type === 'number' ? NumberInput : 'input'; // numbers show 0 as a placeholder
  return (
    <Field
      className={`w-full px-[18px] py-2.5 text-sm bg-background border border-cardAccent rounded-xl text-textPrimary font-bold focus:ring-1 focus:ring-primary/50 outline-none transition-all placeholder:text-secondary/50 ${className}`}
      {...props}
    />
  );
};

export const Badge: React.FC<{ children: React.ReactNode, variant?: 'primary' | 'danger' | 'success' }> = ({ children, variant = 'primary' }) => {
  const styles = {
    primary: 'bg-primary/10 text-primary border-primary/20',
    danger: 'bg-red-500/10 text-red-500 border-red-500/20',
    success: 'bg-accentGreen/10 text-accentGreen border-accentGreen/20'
  };
  return (
    <span className={`px-2 py-1 rounded-lg text-xs font-black border ${styles[variant]}`}>
      {children}
    </span>
  );
};

    export interface EmptyStateProps {
      icon ?: LucideIcon;
    title: string;
    description?: string;
    actionLabel?: string;
  onAction?: () => void;
    variant?: 'empty' | 'error';
    compact?: boolean;
}

    export const EmptyState: React.FC<EmptyStateProps> = ({
      icon,
      title,
      description,
      actionLabel,
      onAction,
      variant = 'empty',
      compact = false,
}) => {
  const Icon = icon ?? (variant === 'error' ? AlertTriangle : Inbox);
      const isError = variant === 'error';
      return (
      <div
        className={`flex flex-col items-center justify-center ${compact ? 'py-8 px-4' : 'py-12 px-6'} text-center animate-in fade-in zoom-in duration-300`}
        role={isError ? 'alert' : undefined}
      >
        <div
          className={`${compact ? 'w-12 h-12 rounded-2xl mb-3' : 'w-16 h-16 rounded-3xl mb-4'} flex items-center justify-center border shadow-inner ${isError ? 'bg-red-500/10 border-red-500/20' : 'bg-surface border-cardAccent'
            }`}
        >
          <Icon size={compact ? 24 : 34} className={isError ? 'text-red-400' : 'text-secondary opacity-50'} />
        </div>
        <h3 className={`${compact ? 'text-base' : 'text-xl'} font-black ${isError ? 'text-red-400' : 'text-textPrimary'} mb-1.5`}>{title}</h3>
        {description && (
          <p className="text-secondary text-sm max-w-md mb-4 leading-relaxed font-bold">{description}</p>
        )}
        {actionLabel && onAction && (
          <Button onClick={onAction} variant={isError ? 'outline' : 'primary'} size={compact ? 'sm' : 'md'} className="px-5 gap-2">
            {isError && <RefreshCw size={14} />}
            {actionLabel}
          </Button>
        )}
      </div>
      );
};
