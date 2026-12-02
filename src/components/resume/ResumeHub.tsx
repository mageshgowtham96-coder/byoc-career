import React from 'react';
import { IntakeTab } from '../intake/IntakeTab';

/** The master resume is managed here; job-specific tailoring starts from a job card. */
export const ResumeHub: React.FC = () => (
  <section className="space-y-4">
    <IntakeTab />
  </section>
);
