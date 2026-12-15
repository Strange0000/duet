import React from 'react';
import { Check } from 'lucide-react';

export default function SignupProgress({ step }) {
  return <ol className="account-steps" aria-label="Signup progress">
    {['Email', 'Account', 'Profile', 'Photo'].map((label, index) =>
      <li key={label} aria-current={index === step ? 'step' : undefined} data-done={index < step || undefined}>
        <span aria-hidden="true">{index < step ? <Check size={14} /> : index + 1}</span>{label}
      </li>)}
  </ol>;
}
