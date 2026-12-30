import React, { useState, useMemo } from 'react';
import {
  Trash2,
  ChevronUp,
  ChevronDown,
  Sparkles,
  Plus,
  Minus,
  X,
  Split,
  Layers,
  Sliders
} from 'lucide-react';
import { ROW_TYPES } from '../../utils/musicConstants.js';
import ChordHelper from './ChordHelper';
import { handleLeadInputChange } from '../../utils/leadNoteHelper.js';
import {
  findChordsInLine,
  transposeChordAtIndex,
  transposeLeadLine
} from '../../services/transposer.js';

export default function SongRowEditor({
  row,
  index,
  totalRows,
  selectedKey,
  smartLead = false,
  onChange,
  onDelete,
  onMoveUp,
  onMoveDown,
  onInsertBelow,
  onInsertAbove,
  onSplitSection,
  onInsertSectionBelow,
  onKeyDown
}) {
  const [showHelper, setShowHelper] = useState(false);
  const [showInsertMenu, setShowInsertMenu] = useState(false);
  const isPastingRef = React.useRef(false);
  const lastLeadKeyRef = React.useRef(null);
  const selectionReplacedRef = React.useRef(false);

  // Parse all chords present in this row if it's a chords row
  const chordsInLine = useMemo(() => {
    if (!row || row.type !== 'chords') return [];
    return findChordsInLine(row.content || '');
  }, [row?.type, row?.content]);

  // Transpose a single chord in this line without affecting any other chords
  const handleTransposeSingleChord = (chordIdx, semitoneDelta) => {
    const updated = transposeChordAtIndex(row.content || '', chordIdx, semitoneDelta, selectedKey || 'sharp');
    onChange({
      ...row,
      content: updated
    });
  };

  // Transpose this specific lead line independently without affecting any other lines
  const handleTransposeLead = (semitoneDelta) => {
    const updated = transposeLeadLine(row.content || '', semitoneDelta, selectedKey || 'sharp');
    onChange({
      ...row,
      content: updated
    });
  };

  const handleTypeChange = (e) => {
    onChange({
      ...row,
      type: e.target.value
    });
  };

  const handlePaste = () => {
    isPastingRef.current = true;
  };

  const handleLeadKeyDown = (e) => {
    if (row.type === 'lead') {
      const target = e.target;
      selectionReplacedRef.current =
        typeof target.selectionStart === 'number' &&
        typeof target.selectionEnd === 'number' &&
        target.selectionEnd > target.selectionStart;

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        lastLeadKeyRef.current = {
          key: e.key,
          shiftKey: Boolean(e.shiftKey),
          time: Date.now()
        };
      } else {
        lastLeadKeyRef.current = null;
      }
    }
    onKeyDown?.(e, index);
  };

  const handleLeadBeforeInput = (e) => {
    if (row.type !== 'lead') return;
    const target = e.target;
    selectionReplacedRef.current =
      typeof target.selectionStart === 'number' &&
      typeof target.selectionEnd === 'number' &&
      target.selectionEnd > target.selectionStart;
  };

  const handleContentChange = (e) => {
    const rawValue = e.target.value;
    const inputType = e.nativeEvent?.inputType || '';
    const insertedData = typeof e.nativeEvent?.data === 'string' ? e.nativeEvent.data : '';
    const isPaste = isPastingRef.current || inputType === 'insertFromPaste';
    isPastingRef.current = false;

    const selectionReplaced = selectionReplacedRef.current;
    selectionReplacedRef.current = false;

    const recentKey = lastLeadKeyRef.current;
    lastLeadKeyRef.current = null;

    if (row.type === 'lead' && smartLead && selectedKey && !isPaste) {
      const cursor = e.target.selectionStart;
      const isCoarsePointer =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;

      const hasPhysicalLetterKey =
        recentKey &&
        Date.now() - recentKey.time < 500 &&
        /^[a-zA-Z]$/.test(recentKey.key);

      // Desktop physical keyboard: Shift+A-G -> high octave ('), CapsLock without Shift -> normal octave
      // Mobile virtual keyboard (coarse pointer or Unidentified/Process key): lowercase -> normal, uppercase -> high octave
      const highOctave = !isCoarsePointer && hasPhysicalLetterKey ? Boolean(recentKey.shiftKey) : false;
      const mobileUpperToHighOctave = isCoarsePointer || !hasPhysicalLetterKey;

      const { content: transformed, cursorOffset } = handleLeadInputChange(
        rawValue,
        row.content || '',
        cursor,
        selectedKey,
        isPaste,
        {
          highOctave,
          mobileUpperToHighOctave,
          inputType,
          insertedData,
          selectionReplaced
        }
      );

      onChange({
        ...row,
        content: transformed
      });

      if (cursorOffset !== 0 && typeof cursor === 'number') {
        const inputEl = e.target;
        const newPos = cursor + cursorOffset;
        setTimeout(() => {
          if (inputEl && typeof inputEl.setSelectionRange === 'function') {
            inputEl.setSelectionRange(newPos, newPos);
          }
        }, 0);
      }
      return;
    }

    onChange({
      ...row,
      content: rawValue
    });
  };

  const handleInsertSnippet = (snippet) => {
    const current = row.content || '';
    onChange({
      ...row,
      content: current + snippet
    });
  };

  const getPlaceholder = () => {
    switch (row.type) {
      case 'chords':
        return 'e.g. C   F   G   Am7   C/E';
      case 'lyrics':
        return 'Enter song lyrics for this line...';
      case 'lead':
        return 'e.g. E4 G4 C5 G4 E4 (Piano melody)';
      case 'bass':
        return 'e.g. C3 G3 C4 (Bass / Left hand notes)';
      case 'notes':
        return 'e.g. Arpeggiate gently, sustain pedal';
      case 'custom':
      default:
        return 'Custom text or notation...';
    }
  };

  const isMono = row.type === 'chords' || row.type === 'lead' || row.type === 'bass' || row.type === 'custom';
  const canUseHelper = row.type === 'chords' || row.type === 'lead' || row.type === 'bass';

  return (
    <div className="editor-row-item">
      <div className="editor-row-header">
        <div className="editor-row-type-group">
          <select
            className="form-select editor-row-type-select"
            value={row.type}
            onChange={handleTypeChange}
            aria-label="Row content type"
          >
            {ROW_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>

          {canUseHelper && (
            <button
              type="button"
              className={`btn btn-sm editor-helper-toggle-btn ${showHelper ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setShowHelper(!showHelper)}
              title="Toggle quick musical pickers"
            >
              <Sparkles size={13} />
              <span className="hide-extra-small">Quick Chips</span>
            </button>
          )}

          {row?.type === 'lead' && (
            <div className="editor-row-lead-transposer" style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
              <button
                type="button"
                className="btn btn-sm btn-secondary editor-transposer-btn"
                onClick={() => handleTransposeLead(-1)}
                title="Transpose this lead line down 1 semitone"
                aria-label="Transpose lead line down 1 semitone"
                style={{ padding: '3px 7px', minWidth: '26px', height: '28px', lineHeight: 1 }}
              >
                <Minus size={13} />
              </button>
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  color: 'var(--color-primary)',
                  padding: '2px 6px',
                  background: 'rgba(99, 102, 241, 0.1)',
                  borderRadius: 'var(--radius-sm, 4px)',
                  letterSpacing: '0.02em',
                  userSelect: 'none'
                }}
                title="Independent Line-wise Lead Transposer"
              >
                Lead
              </span>
              <button
                type="button"
                className="btn btn-sm btn-secondary editor-transposer-btn"
                onClick={() => handleTransposeLead(1)}
                title="Transpose this lead line up 1 semitone"
                aria-label="Transpose lead line up 1 semitone"
                style={{ padding: '3px 7px', minWidth: '26px', height: '28px', lineHeight: 1 }}
              >
                <Plus size={13} />
              </button>
            </div>
          )}
        </div>

        <div className="editor-row-actions">
          {/* Plus icon to insert new row directly below */}
          <button
            type="button"
            className={`btn-ghost editor-icon-btn ${showInsertMenu ? 'btn-primary' : ''}`}
            onClick={() => setShowInsertMenu(!showInsertMenu)}
            title="Insert row below (Chords, Lyrics, Lead notes...)"
            aria-label="Insert row below"
            style={{
              color: showInsertMenu ? '#ffffff' : 'var(--color-primary)',
              background: showInsertMenu ? 'var(--color-primary)' : 'rgba(99, 102, 241, 0.1)',
              borderRadius: 'var(--radius-sm)',
              padding: '4px'
            }}
          >
            <Plus size={16} />
          </button>

          <button
            type="button"
            className="btn-ghost editor-icon-btn"
            onClick={onMoveUp}
            disabled={index === 0}
            title="Move row up"
            aria-label="Move row up"
          >
            <ChevronUp size={16} />
          </button>
          <button
            type="button"
            className="btn-ghost editor-icon-btn"
            onClick={onMoveDown}
            disabled={index === totalRows - 1}
            title="Move row down"
            aria-label="Move row down"
          >
            <ChevronDown size={16} />
          </button>
          <button
            type="button"
            className="btn-ghost text-danger editor-icon-btn"
            onClick={onDelete}
            title="Delete row"
            aria-label="Delete row"
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>

      <input
        id={`row-input-${row.id}`}
        type="text"
        enterKeyHint="enter"
        className={`form-input editor-row-input ${isMono ? 'font-mono-input' : ''}`}
        value={row.content || ''}
        onChange={handleContentChange}
        onBeforeInput={handleLeadBeforeInput}
        onPaste={handlePaste}
        onKeyDown={handleLeadKeyDown}
        placeholder={getPlaceholder()}
        aria-label={`${row.type} content`}
        autoCapitalize={row.type === 'lead' ? 'off' : undefined}
        autoCorrect={row.type === 'lead' ? 'off' : undefined}
        spellCheck={row.type === 'lead' ? false : undefined}
        autoComplete={row.type === 'lead' ? 'off' : undefined}
      />

      {/* Individual Chord Transposer Bar (Only visible when chords are present) */}
      {row?.type === 'chords' && chordsInLine.length > 0 && (
        <div
          className="editor-chord-transposer-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '6px',
            marginTop: '6px',
            padding: '4px 8px',
            background: 'var(--bg-card, rgba(255, 255, 255, 0.03))',
            border: '1px solid var(--border-subtle, rgba(255, 255, 255, 0.08))',
            borderRadius: 'var(--radius-sm, 6px)'
          }}
        >
          <span
            style={{
              fontSize: '0.73rem',
              fontWeight: 700,
              color: 'var(--chord-text, var(--color-primary))',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              marginRight: '2px',
              userSelect: 'none'
            }}
          >
            <Sliders size={12} />
            Chords:
          </span>
          {chordsInLine.map((c, chordIdx) => (
            <div
              key={`${c.startIndex}_${c.chord}_${chordIdx}`}
              className="editor-chord-chip"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                background: 'var(--bg-card-hover, rgba(99, 102, 241, 0.08))',
                border: '1px solid var(--border-medium, rgba(99, 102, 241, 0.25))',
                borderRadius: '14px',
                padding: '2px 4px',
                gap: '2px'
              }}
            >
              <button
                type="button"
                className="btn-ghost"
                onClick={() => handleTransposeSingleChord(chordIdx, -1)}
                title={`Transpose ${c.chord} down 1 semitone`}
                aria-label={`Transpose ${c.chord} down 1 semitone`}
                style={{
                  padding: '1px 5px',
                  fontSize: '0.8rem',
                  lineHeight: 1,
                  borderRadius: '10px',
                  minWidth: '18px',
                  height: '20px',
                  color: 'var(--text-secondary)'
                }}
              >
                −
              </button>
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  color: 'var(--chord-text, var(--color-primary))',
                  padding: '0 3px',
                  userSelect: 'none'
                }}
              >
                {c.chord}
              </span>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => handleTransposeSingleChord(chordIdx, 1)}
                title={`Transpose ${c.chord} up 1 semitone`}
                aria-label={`Transpose ${c.chord} up 1 semitone`}
                style={{
                  padding: '1px 5px',
                  fontSize: '0.8rem',
                  lineHeight: 1,
                  borderRadius: '10px',
                  minWidth: '18px',
                  height: '20px',
                  color: 'var(--text-secondary)'
                }}
              >
                +
              </button>
            </div>
          ))}
        </div>
      )}

      {showHelper && canUseHelper && (
        <ChordHelper rowType={row.type} onInsert={handleInsertSnippet} selectedKey={selectedKey} />
      )}

      {/* Insert Row In-Between Panel */}
      {showInsertMenu && (
        <div
          className="editor-insert-between-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
            marginTop: '8px',
            padding: '8px 12px',
            background: 'linear-gradient(135deg, rgba(99, 102, 241, 0.08) 0%, rgba(168, 85, 247, 0.08) 100%)',
            border: '1.5px dashed var(--color-primary)',
            borderRadius: 'var(--radius-md)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.8rem', fontWeight: '700', color: 'var(--color-primary)', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Plus size={14} /> Insert below:
            </span>

            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => {
                onInsertBelow?.('chords');
                setShowInsertMenu(false);
              }}
              style={{ fontSize: '0.78rem', padding: '3px 8px', fontWeight: '600' }}
            >
              + Chords
            </button>

            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => {
                onInsertBelow?.('lyrics');
                setShowInsertMenu(false);
              }}
              style={{ fontSize: '0.78rem', padding: '3px 8px', fontWeight: '600' }}
            >
              + Lyrics
            </button>

            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => {
                onInsertBelow?.('lead');
                setShowInsertMenu(false);
              }}
              style={{ fontSize: '0.78rem', padding: '3px 8px', color: '#b45309', fontWeight: '600' }}
            >
              + Lead
            </button>

            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => {
                onInsertBelow?.('bass');
                setShowInsertMenu(false);
              }}
              style={{ fontSize: '0.78rem', padding: '3px 8px', color: '#0369a1', fontWeight: '600' }}
            >
              + Bass
            </button>

            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => {
                onInsertBelow?.('notes');
                setShowInsertMenu(false);
              }}
              style={{ fontSize: '0.78rem', padding: '3px 8px', fontWeight: '600' }}
            >
              + Note
            </button>

            {index > 0 && onSplitSection && (
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => {
                  onSplitSection();
                  setShowInsertMenu(false);
                }}
                style={{
                  fontSize: '0.78rem',
                  padding: '3px 8px',
                  color: 'var(--color-primary)',
                  fontWeight: '700',
                  border: '1px dashed var(--color-primary)',
                  background: 'rgba(99, 102, 241, 0.12)'
                }}
                title="Divide this section into two parts at this row"
              >
                <Split size={13} /> ✂ Divide Section Here
              </button>
            )}

            {onInsertSectionBelow && (
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => {
                  onInsertSectionBelow();
                  setShowInsertMenu(false);
                }}
                style={{ fontSize: '0.78rem', padding: '3px 8px', fontWeight: '600' }}
                title="Create a new section directly below this section"
              >
                <Layers size={13} /> + New Section
              </button>
            )}
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowInsertMenu(false)}
            style={{ fontSize: '0.75rem', padding: '2px 6px', color: 'var(--text-muted)' }}
          >
            ✕ Close
          </button>
        </div>
      )}
    </div>
  );
}
