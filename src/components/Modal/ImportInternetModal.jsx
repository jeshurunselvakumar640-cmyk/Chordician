import React, { useState } from 'react';
import {
  Search,
  Globe,
  Sparkles,
  X,
  Loader2,
  AlertCircle,
  ArrowRight,
  ExternalLink
} from 'lucide-react';
import { searchInternetSongs } from '../../services/internetSongImporter.js';
import { useToast } from '../../context/ToastContext.jsx';

export default function ImportInternetModal({
  isOpen,
  onClose,
  onSelectUrlResult,
  searchQuery: controlledQuery,
  onSearchQueryChange,
  searchResults: controlledResults,
  onSearchResultsChange
}) {
  const { showToast } = useToast();

  const [localQuery, setLocalQuery] = useState('');
  const [localResults, setLocalResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);

  const searchQuery = controlledQuery !== undefined ? controlledQuery : localQuery;
  const setSearchQuery = onSearchQueryChange || setLocalQuery;
  const searchResults = controlledResults !== undefined ? controlledResults : localResults;
  const setSearchResults = onSearchResultsChange || setLocalResults;

  if (!isOpen) return null;

  const handleSearch = async (queryParam = null) => {
    const q = (typeof queryParam === 'string' ? queryParam : searchQuery).trim();
    if (!q) {
      showToast('Please enter a song title to search.', 'warning');
      return;
    }

    setIsSearching(true);
    setSearchResults([]);
    setErrorMessage(null);

    try {
      const res = await searchInternetSongs(q);
      setIsSearching(false);

      if (res.success && Array.isArray(res.results) && res.results.length > 0) {
        setSearchResults(res.results);
        showToast(
          `Found ${res.results.length} chord source${res.results.length > 1 ? 's' : ''}. Select one to import via URL!`,
          'success'
        );
      } else {
        setErrorMessage(res.error || 'No matching chord pages were found for this song.');
      }
    } catch (err) {
      setIsSearching(false);
      setErrorMessage(err.message || 'An error occurred during internet search.');
    }
  };

  const handlePickResult = (candidate) => {
    if (!candidate?.url) return;
    if (typeof onSelectUrlResult === 'function') {
      onSelectUrlResult(candidate);
    }
    onClose();
  };

  const handleClear = () => {
    setSearchResults([]);
    setErrorMessage(null);
    setSearchQuery('');
  };

  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 1100 }}>
      <div
        className="modal-container import-internet-modal"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '720px', width: '94%' }}
      >
        {/* Modal Header */}
        <div className="modal-header" style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-subtle)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: 'var(--radius-md)',
                background: 'linear-gradient(135deg, var(--color-primary), #8b5cf6)',
                color: 'white',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <Globe size={20} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3 className="modal-title" style={{ margin: 0, fontSize: '1.15rem' }}>
                Import from Internet
              </h3>
              <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                Search chord websites via Tavily and automatically import from the selected URL
              </p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="modal-body" style={{ padding: '18px 20px', maxHeight: '72dvh', overflowY: 'auto' }}>
          {/* Search Input Box */}
          <div className="import-internet-search-row" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
            <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 0 }}>
              <Search
                size={18}
                style={{
                  position: 'absolute',
                  left: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                  pointerEvents: 'none'
                }}
              />
              <input
                type="text"
                className="form-input font-sans"
                placeholder="Enter song name (e.g. Pavitra Aatma Aa, Uyar Malaiyo)..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isSearching) {
                    e.preventDefault();
                    handleSearch();
                  }
                }}
                disabled={isSearching}
                style={{ paddingLeft: '38px', paddingRight: '34px', height: '44px', fontSize: '0.94rem' }}
                autoFocus
              />
              {searchQuery && !isSearching && (
                <button
                  type="button"
                  onClick={handleClear}
                  aria-label="Clear search"
                  style={{
                    position: 'absolute',
                    right: '8px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    padding: '4px'
                  }}
                >
                  <X size={16} />
                </button>
              )}
            </div>

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleSearch()}
              disabled={isSearching || !searchQuery.trim()}
              style={{ minWidth: '148px', height: '44px', justifyContent: 'center', flexShrink: 0 }}
            >
              {isSearching ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  <span>Searching...</span>
                </>
              ) : (
                <>
                  <Sparkles size={16} />
                  <span>Import Chords</span>
                </>
              )}
            </button>
          </div>

          {/* Live Searching State */}
          {isSearching && (
            <div
              style={{
                padding: '16px 18px',
                backgroundColor: 'rgba(99, 102, 241, 0.08)',
                border: '1px solid rgba(99, 102, 241, 0.25)',
                borderRadius: 'var(--radius-md)',
                marginBottom: '16px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                <Loader2 size={19} className="animate-spin" style={{ color: 'var(--color-primary)' }} />
                <strong style={{ fontSize: '0.92rem', color: 'var(--text-main)' }}>
                  Searching chord websites for "{searchQuery.trim()}"...
                </strong>
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', paddingLeft: '29px' }}>
                Ranking pages containing chord progressions and lyrics...
              </div>
            </div>
          )}

          {/* Error Banner */}
          {errorMessage && !isSearching && (
            <div
              style={{
                padding: '12px 14px',
                backgroundColor: 'rgba(239, 68, 68, 0.1)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                borderRadius: 'var(--radius-md)',
                marginBottom: '14px',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
                color: '#ef4444',
                fontSize: '0.86rem'
              }}
            >
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
              <div style={{ minWidth: 0 }}>
                <strong>No search results found</strong>
                <p style={{ margin: '2px 0 0', color: 'var(--text-muted)', fontSize: '0.82rem', lineHeight: 1.45 }}>
                  {errorMessage}
                </p>
              </div>
            </div>
          )}

          {/* Search Results Selection List */}
          {searchResults.length > 0 && !isSearching && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
                  Select a result to extract with Import from URL ({searchResults.length} found):
                </span>
              </div>

              {searchResults.map((item) => (
                <div
                  key={item.url}
                  onClick={() => handlePickResult(item)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handlePickResult(item);
                    }
                  }}
                  style={{
                    padding: '12px 14px',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--bg-surface)',
                    border: item.hasChordSignals
                      ? '1px solid rgba(99, 102, 241, 0.32)'
                      : '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    cursor: 'pointer',
                    transition: 'border-color var(--transition-fast), transform var(--transition-fast)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0, flex: '1 1 260px' }}>
                      <div style={{ fontWeight: 700, fontSize: '0.94rem', color: 'var(--text-main)', lineHeight: 1.35, wordBreak: 'break-word' }}>
                        {item.title}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
                        <span
                          className="badge badge-primary"
                          style={{ fontSize: '0.72rem', padding: '2px 8px' }}
                        >
                          {item.domain}
                        </span>
                        {item.hasChordSignals && (
                          <span
                            className="badge badge-success"
                            style={{ fontSize: '0.72rem', padding: '2px 8px' }}
                          >
                            {item.chordSignalReason || 'Chord Match'}
                          </span>
                        )}
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          style={{
                            fontSize: '0.74rem',
                            color: 'var(--text-muted)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            textDecoration: 'none',
                            maxWidth: '240px',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                          title={item.url}
                        >
                          <span>{item.url}</span>
                          <ExternalLink size={11} style={{ flexShrink: 0 }} />
                        </a>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePickResult(item);
                      }}
                      style={{ flexShrink: 0, minHeight: '36px' }}
                    >
                      <span>Import from URL</span>
                      <ArrowRight size={14} />
                    </button>
                  </div>

                  {item.snippet && (
                    <p style={{
                      margin: 0,
                      fontSize: '0.8rem',
                      color: 'var(--text-muted)',
                      lineHeight: 1.45,
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden'
                    }}>
                      {item.snippet}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Sample quick search pills */}
          {searchResults.length === 0 && !isSearching && (
            <div style={{ marginTop: '14px' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginRight: '8px' }}>
                Try searching a song title:
              </span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
                {['Pavitra Aatma Aa', 'Uyar Malaiyo', 'Maravaamal Ninaiththeeraiyaa', '10,000 Reasons Matt Redman', 'Way Maker Sinach'].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setSearchQuery(sample);
                      handleSearch(sample);
                    }}
                    style={{ fontSize: '0.78rem', padding: '4px 10px', border: '1px dashed var(--border-medium)' }}
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div
          className="modal-footer"
          style={{
            padding: '14px 20px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px'
          }}
        >
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
          >
            Close
          </button>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => handleSearch()}
            disabled={isSearching || !searchQuery.trim()}
          >
            <Search size={14} />
            <span>Search Chords</span>
          </button>
        </div>
      </div>
    </div>
  );
}
