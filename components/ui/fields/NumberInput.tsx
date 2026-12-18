// Drop-in replacement for <input type="number">. A value of 0 (or none) is shown as an EMPTY field whose
// placeholder is "0", so typing 10 never means deleting a 0 first. What the user types is kept as typed
// ("0", "0.5", "1.") and only replaced when the parent sets a different number (clamping, reset, loading).
import React, { useState } from 'react';
import { numberToText, sameNumber } from './logic';

export type NumberInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & { type?: 'number' };

export const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput(
  { value, defaultValue, onChange, placeholder, inputMode, ...rest }, ref,
) {
  const controlled = value !== undefined;
  const [text, setText] = useState(() => numberToText(controlled ? value : defaultValue));
  const shown = controlled && !sameNumber(text, value) ? numberToText(value) : text;
  return (
    <input
      {...rest}
      ref={ref}
      type="number"
      inputMode={inputMode ?? 'decimal'}
      value={shown}
      placeholder={placeholder ?? '0'}
      onChange={(e) => { setText(e.target.value); onChange?.(e); }}
    />
  );
});
