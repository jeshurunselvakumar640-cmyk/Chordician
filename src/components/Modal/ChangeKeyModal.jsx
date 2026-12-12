import React, { useState, useEffect } from 'react';
import { X, KeyRound, ArrowRight, AlertTriangle, Loader2, Check } from 'lucide-react';
import { MAJOR_KEYS, MINOR_KEYS } from '../../utils/musicConstants.js';
import { formatKeyDisplayName, formatSemitoneIntervalLabel } from '../../services/transposer.js';

export default function ChangeKeyModal({
  isOpen,
  songTitle = '',
  currentKey = 'C',
  isSubmitting = false,
  onConfirm,
  onCancel
}) {
  const normalizedCurrent = currentKey || 'C';
  const [selectedKey, setSelectedKey] = useState(normalizedCurrent);
  const [isConfirmStep, setIsConfirmStep] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSelectedKey(normalizedCurrent);
      setIsConfirmStep(false);
    }
  }, [isOpen, normalizedCurrent]);

  if (!isOpen) return null;

  const isSameKey = selectedKey === normalizedCurrent;
  const intervalLabel = formatSemitoneIntervalLabel(normalizedCurrent, selectedKey);

  const handlePrimaryAction = () => {
    if (isSameKey || isSubmitting) return;
    if (!isConfirmStep) {
      setIsConfirmStep(true);
      return;
    }
    onConfirm?.(selectedKey);
  };

  return (
    <div className="modal-overlay" onClick={!isSubmitting ? onCancel : undefined} style={{ zIndex: 1150 }}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '480px', width: '100%' }}
      >
        {/* Header */}
        <div className="modal-header" style={{ marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--color-primary-light)',
                color: 'var(--color-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <KeyRound size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3 className="modal-title" style={{ margin: 0, fontSize: '1.15rem' }}>
                Change Song Key
              </h3>
              {songTitle && (
                <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: 'var(--text-muted)', wordBreak: 'break-word' }}>
                  {songTitle}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-icon-sm"
            onClick={onCancel}
            disabled={isSubmitting}
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        {/* Key Selection Summary */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr auto 1fr',
            alignItems: 'center',
            gap: '10px',
            padding: '14px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            marginBottom: '16px'
          }}
        >
          <div>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '4px' }}>
              Current Key
            </div>
            <div className="badge badge-key" style={{ fontSize: '0.95rem', padding: '5px 12px' }}>
              {normalizedCurrent}
            </div>
          </div>

          <ArrowRight size={18} style={{ color: 'var(--color-primary)' }} />

          <div>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '4px' }}>
              New Key
            </div>
            <div
              className="badge badge-primary"
              style={{ fontSize: '0.95rem', padding: '5px 12px', fontFamily: 'var(--font-mono)', fontWeight: 700 }}
            >
              {selectedKey}
            </div>
          </div>
        </div>

        {!isConfirmStep ? (
          <>
            <div className="form-group" style={{ marginBottom: '14px' }}>
              <label htmlFor="permanent-key-select" className="form-label">
                Select New Canonical Key
              </label>
              <select
                id="permanent-key-select"
                className="form-select font-mono-input"
                value={selectedKey}
                onChange={(e) => setSelectedKey(e.target.value)}
                disabled={isSubmitting}
              >
                <optgroup label="Major Keys">
                  {MAJOR_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {k} Major
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Minor Keys">
                  {MINOR_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {k.replace(/m$/, ' Minor')} ({k})
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div
              style={{
                padding: '10px 14px',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                fontSize: '0.84rem',
                color: 'var(--text-secondary)',
                marginBottom: '12px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px'
              }}
            >
              <span>Transposition interval:</span>
              <strong style={{ color: 'var(--color-primary)', fontFamily: 'var(--font-mono)' }}>
                {intervalLabel}
              </strong>
            </div>

            <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', lineHeight: 1.5, margin: 0 }}>
              Unlike temporary performance transposition, changing the song key permanently transposes and saves all chords, lead notes, and bass notes in Firestore.
            </p>
          </>
        ) : (
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '10px'
            }}
          >
            <AlertTriangle size={20} style={{ color: '#f59e0b', flexShrink: 0, marginTop: '2px' }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: '0.94rem', color: 'var(--text-main)', marginBottom: '4px' }}>
                Confirm Permanent Transposition
              </div>
              <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Change this song from <strong>{formatKeyDisplayName(normalizedCurrent)}</strong> to{' '}
                <strong>{formatKeyDisplayName(selectedKey)}</strong>? All chords and musical notes will be permanently transposed.
              </p>
              <div style={{ marginTop: '6px', fontSize: '0.78rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                Interval: {intervalLabel}
              </div>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="modal-actions" style={{ marginTop: '20px' }}>
          <button
            type="button"
            className="btn btn-secondary modal-btn"
            onClick={() => {
              if (isConfirmStep && !isSubmitting) {
                setIsConfirmStep(false);
              } else {
                onCancel?.();
              }
            }}
            disabled={isSubmitting}
          >
            {isConfirmStep ? 'Back' : 'Cancel'}
          </button>

          <button
            type="button"
            className="btn btn-primary modal-btn"
            onClick={handlePrimaryAction}
            disabled={isSameKey || isSubmitting}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Saving Key...</span>
              </>
            ) : isConfirmStep ? (
              <>
                <Check size={16} />
                <span>Confirm Permanent Change</span>
              </>
            ) : (
              <span>Continue</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
