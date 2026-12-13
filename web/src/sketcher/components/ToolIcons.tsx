import React from 'react';
import { RingTemplateId } from '../core/types';

export const LassoIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M 6 13.5 C 2.5 12 2.5 6.5 6.8 4.5 C 11 2.5 17 4.2 17 8.8 C 17 12.6 12.6 14.6 8.2 14.1" strokeDasharray="2.6 2.1" />
    <circle cx="7" cy="14" r="2" fill="currentColor" stroke="none" />
    <path d="M 7 15.8 C 7 17.4 9.5 17.8 11.2 16.5" />
  </svg>
);

export const BondSingleIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <line x1="4" y1="15" x2="16" y2="5" />
  </svg>
);

export const BondDoubleIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <line x1="3.5" y1="13" x2="14.5" y2="4" />
    <line x1="5.5" y1="16" x2="16.5" y2="7" />
  </svg>
);

export const BondTripleIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <line x1="2.5" y1="11.5" x2="13.5" y2="2.5" />
    <line x1="4.5" y1="14.5" x2="15.5" y2="5.5" />
    <line x1="6.5" y1="17.5" x2="17.5" y2="8.5" />
  </svg>
);

export const BondWedgeIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor">
    <polygon points="3.5,14.5 14.5,3 17.5,6.5" />
  </svg>
);

export const BondDashIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
    <line x1="4.5" y1="14.5" x2="5.8" y2="15.8" />
    <line x1="6.8" y1="11.8" x2="8.8" y2="13.8" />
    <line x1="9.2" y1="9" x2="11.8" y2="11.6" />
    <line x1="11.6" y1="6.2" x2="14.8" y2="9.4" />
    <line x1="14" y1="3.4" x2="17.8" y2="7.2" />
  </svg>
);

export const ChainIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="2,13 6,7 10,13 14,7 18,13" />
  </svg>
);

export const RingIcon: React.FC<{ id: RingTemplateId }> = ({ id }) => {
  switch (id) {
    case 'cyclopropane':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <polygon points="10,3.5 16.5,15.5 3.5,15.5" />
        </svg>
      );
    case 'cyclobutane':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <rect x="4" y="4" width="12" height="12" />
        </svg>
      );
    case 'cyclopentane':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <polygon points="10,2.8 17,8 14.3,16.2 5.7,16.2 3,8" />
        </svg>
      );
    case 'cyclohexane':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <polygon points="10,2.5 16.5,6.2 16.5,13.8 10,17.5 3.5,13.8 3.5,6.2" />
        </svg>
      );
    case 'benzene':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
          <polygon points="10,2.5 16.5,6.2 16.5,13.8 10,17.5 3.5,13.8 3.5,6.2" />
          <circle cx="10" cy="10" r="4.1" strokeWidth="1.35" />
        </svg>
      );
    case 'pyridine':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <polyline points="12.5,3.8 16.5,6.2 16.5,13.8 10,17.5 3.5,13.8 3.5,6.2 7.5,3.8" />
          <circle cx="10" cy="10.2" r="3.6" strokeWidth="1.2" />
          <text x="10" y="6.2" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="currentColor" stroke="none">
            N
          </text>
        </svg>
      );
    case 'cycloheptane':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
          <polygon points="10,2.5 15.8,5.3 17.3,11.6 13.2,16.8 6.8,16.8 2.7,11.6 4.2,5.3" />
        </svg>
      );
    case 'cyclooctane':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
          <polygon points="7.2,2.8 12.8,2.8 17.2,7.2 17.2,12.8 12.8,17.2 7.2,17.2 2.8,12.8 2.8,7.2" />
        </svg>
      );
    case 'naphthalene':
      return (
        <svg width="18" height="18" viewBox="0 0 22 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <polygon points="6.5,4.2 11,6.8 11,13.2 6.5,15.8 2,13.2 2,6.8" />
          <polygon points="15.5,4.2 20,6.8 20,13.2 15.5,15.8 11,13.2 11,6.8" />
          <circle cx="6.5" cy="10" r="2.5" strokeWidth="1.15" />
          <circle cx="15.5" cy="10" r="2.5" strokeWidth="1.15" />
        </svg>
      );
    case 'piperidine':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <polyline points="12.5,3.8 16.5,6.2 16.5,13.8 10,17.5 3.5,13.8 3.5,6.2 7.5,3.8" />
          <text x="10" y="6.2" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="currentColor" stroke="none">N</text>
        </svg>
      );
    case 'piperazine':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <polyline points="12.5,3.8 16.5,6.2 16.5,13.8 12.5,16.2" />
          <polyline points="7.5,16.2 3.5,13.8 3.5,6.2 7.5,3.8" />
          <text x="10" y="6.2" textAnchor="middle" fontSize="6.2" fontWeight="700" fill="currentColor" stroke="none">N</text>
          <text x="10" y="18.2" textAnchor="middle" fontSize="6.2" fontWeight="700" fill="currentColor" stroke="none">N</text>
        </svg>
      );
    case 'morpholine':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <polyline points="12.5,3.8 16.5,6.2 16.5,13.8 12.5,16.2" />
          <polyline points="7.5,16.2 3.5,13.8 3.5,6.2 7.5,3.8" />
          <text x="10" y="6.2" textAnchor="middle" fontSize="6.2" fontWeight="700" fill="currentColor" stroke="none">N</text>
          <text x="10" y="18.2" textAnchor="middle" fontSize="6.2" fontWeight="700" fill="currentColor" stroke="none">O</text>
        </svg>
      );
    case 'pyrrolidine':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <polyline points="12.5,4.2 17,8 14.3,16.2 5.7,16.2 3,8 7.5,4.2" />
          <text x="10" y="6.5" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="currentColor" stroke="none">N</text>
        </svg>
      );
    case 'thf':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <polyline points="12.5,4.2 17,8 14.3,16.2 5.7,16.2 3,8 7.5,4.2" />
          <text x="10" y="6.5" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="currentColor" stroke="none">O</text>
        </svg>
      );
    case 'imidazole':
    case 'pyrazole':
    case 'thiazole':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <polyline points="12.5,4.2 17,8 14.3,16.2 5.7,16.2 3,8 7.5,4.2" />
          <circle cx="10" cy="11" r="3" strokeWidth="1.1" />
          <text x="10" y="6.4" textAnchor="middle" fontSize="6.2" fontWeight="700" fill="currentColor" stroke="none">
            {id === 'thiazole' ? 'S' : 'N'}
          </text>
        </svg>
      );
    case 'indole':
      return (
        <svg width="18" height="18" viewBox="0 0 22 20" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round">
          <polygon points="6.5,4.2 11,6.8 11,13.2 6.5,15.8 2,13.2 2,6.8" />
          <polyline points="11,6.8 16.5,5.5 19.8,10 16.5,14.5 11,13.2" />
          <circle cx="6.5" cy="10" r="2.3" strokeWidth="1.1" />
          <text x="15.5" y="16.5" textAnchor="middle" fontSize="5.5" fontWeight="700" fill="currentColor" stroke="none">N</text>
        </svg>
      );
    case 'quinoline':
      return (
        <svg width="18" height="18" viewBox="0 0 22 20" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round">
          <polygon points="6.5,4.2 11,6.8 11,13.2 6.5,15.8 2,13.2 2,6.8" />
          <polyline points="11,6.8 15.5,4.2 20,6.8 20,13.2 17.6,14.6" />
          <circle cx="6.5" cy="10" r="2.3" strokeWidth="1.1" />
          <circle cx="15.5" cy="10" r="2.3" strokeWidth="1.1" />
          <text x="15.2" y="17.2" textAnchor="middle" fontSize="5.5" fontWeight="700" fill="currentColor" stroke="none">N</text>
        </svg>
      );
  }
};

export type SymbolToolId =
  | 'charge-plus'
  | 'charge-minus'
  | 'charge-circle-plus'
  | 'charge-circle-minus'
  | 'radical'
  | 'chiral-mark';

export const SymbolIcon: React.FC<{ id: SymbolToolId }> = ({ id }) => {
  switch (id) {
    case 'charge-plus':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
          <line x1="10" y1="4.5" x2="10" y2="15.5" />
          <line x1="4.5" y1="10" x2="15.5" y2="10" />
        </svg>
      );
    case 'charge-minus':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
          <line x1="4.5" y1="10" x2="15.5" y2="10" />
        </svg>
      );
    case 'charge-circle-plus':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round">
          <circle cx="10" cy="10" r="7" />
          <line x1="10" y1="6.4" x2="10" y2="13.6" />
          <line x1="6.4" y1="10" x2="13.6" y2="10" />
        </svg>
      );
    case 'charge-circle-minus':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round">
          <circle cx="10" cy="10" r="7" />
          <line x1="6.4" y1="10" x2="13.6" y2="10" />
        </svg>
      );
    case 'radical':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor">
          <circle cx="10" cy="10" r="3.6" />
        </svg>
      );
    case 'chiral-mark':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
          <line x1="10" y1="3.5" x2="10" y2="16.5" />
          <line x1="4.4" y1="6.8" x2="15.6" y2="13.2" />
          <line x1="15.6" y1="6.8" x2="4.4" y2="13.2" />
        </svg>
      );
  }
};

export const ArrowStyleIcon: React.FC<{ styleId: import('../core/types').ArrowStyle }> = ({ styleId }) => {
  switch (styleId) {
    case 'straight':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <line x1="2.5" y1="10" x2="14.5" y2="10" />
          <polygon points="18,10 12.2,6.5 12.2,13.5" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'straight-half':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <line x1="2.5" y1="12" x2="13.5" y2="12" />
          <polygon points="18.2,12.9 11.4,7.2 13.0,11.1 12.6,12.9" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'dashed':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <line x1="2.5" y1="10" x2="13.5" y2="10" strokeDasharray="2.5 2.5" />
          <polygon points="18,10 12.2,6.5 12.2,13.5" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'dashed-half':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <line x1="2.5" y1="12" x2="11.5" y2="12" strokeDasharray="2.4 2.4" />
          <polygon points="18.2,12.9 11.4,7.2 13.0,11.1 12.6,12.9" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'curved':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
          <path d="M 3 13.5 Q 9.5 3.5 15.4 10.7" />
          <polygon points="17.8,13.5 16.5,7.6 11.8,11.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'curved-half':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
          <path d="M 3 13.8 Q 9.5 3.8 14.8 10.6" />
          <polygon points="17.8,14.2 16.8,7.4 14.8,10.2 13.6,11.2" fill="currentColor" stroke="none" />
        </svg>
      );
  }
};


