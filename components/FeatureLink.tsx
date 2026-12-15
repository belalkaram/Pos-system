import React from 'react';
import { useNavigate } from 'react-router-dom';
import { usePermissions } from '../security/usePermissions';

interface FeatureLinkProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  to: string;
  children: React.ReactNode;
}

/** Internal navigation button that disappears completely if the target path is disabled or unauthorized. */
export const FeatureLink: React.FC<FeatureLinkProps> = ({ to, children, onClick, ...rest }) => {
  const perms = usePermissions();
  const navigate = useNavigate();
  if (!perms.canAccessPath(to)) return null;
  return (
    <button
      type="button"
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        navigate(to);
      }}
    >
      {children}
    </button>
  );
};
