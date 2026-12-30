import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Globe,
  Sparkles,
  UploadCloud,
  Image as ImageIcon,
  FileText,
  X,
  CheckCircle2,
  AlertTriangle,
  Download,
  ArrowRight,
  Loader2,
  ChevronDown,
  ChevronUp,
  Music,
  Check,
  RotateCcw,
  ExternalLink,
  Sliders,
  ClipboardPaste,
  Edit3,
  Eye
} from 'lucide-react';
import { parseSongFromImage, validateImageFile, DEMO_PRESETS } from '../services/aiSongParser.js';
import {
  importSongFromUrl,
  restructureSongTextWithChordexAI,
  SAMPLE_URL_PRESETS,
  SAMPLE_TEXT_PRESETS,
  validateClientUrl
} from '../services/urlSongParser.js';
import { useToast } from '../context/ToastContext.jsx';
import SectionViewer from '../components/SongView/SectionViewer';
import LinkedChordPreviewEditor from '../components/SongView/LinkedChordPreviewEditor';
import KeyBadge from '../components/UI/KeyBadge';
import ImportInternetModal from '../components/Modal/ImportInternetModal';
import { ALL_KEYS } from '../utils/musicConstants.js';
import { exportJsonFile } from '../services/desktopBridge.js';

/**
 * Chordex Musical Scan Loading Experience
 * High-tech musical radar stave and laser scanning playhead
 */
function MusicalScanLoader({ modeTitle, currentStep = 1, message, targetInfo }) {
  return (
    <div className="chordex-musical-scan-card" role="status" aria-live="polite">
      <div className="chordex-scan-header">
        <div className="chordex-scan-badge-row">
          <span className="badge badge-primary">{modeTitle}</span>
          <span className="chordex-scan-step-indicator">Stage {currentStep} of 4</span>
        </div>
        <h3 className="chordex-scan-status-title">{message}</h3>
        {targetInfo && (
          <p className="chordex-scan-target-desc">
            <span className="chordex-scan-target-dot" />
            <span>{targetInfo}</span>
          </p>
        )}
      </div>

      {/* Musical Staff Radar Viewport */}
      <div className="chordex-scan-stave-viewport" aria-hidden="true">
        <div className="chordex-stave-grid">
          <div className="chordex-stave-line" />
          <div className="chordex-stave-line" />
          <div className="chordex-stave-line" />
          <div className="chordex-stave-line" />
          <div className="chordex-stave-line" />
        </div>

        {/* Treble Clef Emblem */}
        <div className="chordex-clef-symbol">𝄞</div>

        {/* Dynamic Harmonic Chords revealing across the staff */}
        <div className="chordex-stave-chords">
          <span className={`chordex-stave-pill ${currentStep >= 1 ? 'revealed' : ''}`} style={{ left: '16%', top: '22%' }}>C</span>
          <span className={`chordex-stave-pill ${currentStep >= 2 ? 'revealed' : ''}`} style={{ left: '38%', top: '48%' }}>Am7</span>
          <span className={`chordex-stave-pill ${currentStep >= 3 ? 'revealed' : ''}`} style={{ left: '60%', top: '15%' }}>Fmaj7</span>
          <span className={`chordex-stave-pill ${currentStep >= 4 ? 'revealed' : ''}`} style={{ left: '80%', top: '38%' }}>G13</span>
        </div>

        {/* Laser Scanning Playhead Sweep */}
        <div className="chordex-scan-playhead">
          <div className="chordex-playhead-beam" />
          <div className="chordex-playhead-pulse" />
        </div>
      </div>

      {/* Sequential Deterministic Stage Pills */}
      <div className="chordex-scan-stages">
        <div className={`chordex-stage-pill ${currentStep >= 1 ? (currentStep > 1 ? 'done' : 'active') : ''}`}>
          <span className="chordex-stage-num">{currentStep > 1 ? '✓' : '1'}</span>
          <span className="chordex-stage-label">Input</span>
        </div>
        <div className="chordex-stage-connector" />
        <div className={`chordex-stage-pill ${currentStep >= 2 ? (currentStep > 2 ? 'done' : 'active') : ''}`}>
          <span className="chordex-stage-num">{currentStep > 2 ? '✓' : '2'}</span>
          <span className="chordex-stage-label">Lyrics & Text</span>
        </div>
        <div className="chordex-stage-connector" />
        <div className={`chordex-stage-pill ${currentStep >= 3 ? (currentStep > 3 ? 'done' : 'active') : ''}`}>
          <span className="chordex-stage-num">{currentStep > 3 ? '✓' : '3'}</span>
          <span className="chordex-stage-label">Chord Detection</span>
        </div>
        <div className="chordex-stage-connector" />
        <div className={`chordex-stage-pill ${currentStep >= 4 ? 'active' : ''}`}>
          <span className="chordex-stage-num">4</span>
          <span className="chordex-stage-label">Songbook</span>
        </div>
      </div>
    </div>
  );
}

export default function ImportSong() {
  const navigate = useNavigate();
  const { showToast } = useToast();

  // Active Import Tab: 'url' | 'paste' | 'image'
  const [activeTab, setActiveTab] = useState('url');

  // Internet Search & Import Modal State (persisted while user picks results)
  const [isInternetModalOpen, setIsInternetModalOpen] = useState(false);
  const [internetSearchQuery, setInternetSearchQuery] = useState('');
  const [internetSearchResults, setInternetSearchResults] = useState([]);

  // URL Import State
  const [urlInput, setUrlInput] = useState('');
  const [selectedUrlPreset, setSelectedUrlPreset] = useState(null);
  const [isAnalyzingUrl, setIsAnalyzingUrl] = useState(false);
  const [urlLoadingStep, setUrlLoadingStep] = useState(1);
  const [urlError, setUrlError] = useState(null);

  // Smart Paste Text State
  const [textInput, setTextInput] = useState('');
  const [textTitle, setTextTitle] = useState('');
  const [textArtist, setTextArtist] = useState('');
  const [selectedTextPreset, setSelectedTextPreset] = useState(null);
  const [isAnalyzingText, setIsAnalyzingText] = useState(false);
  const [pasteLoadingStep, setPasteLoadingStep] = useState(1);
  const [pasteLoadingMessage, setPasteLoadingMessage] = useState('Reading chord and lyric input...');

  // Image / Vision Import State
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [selectedImagePreset, setSelectedImagePreset] = useState(null);
  const [isAnalyzingImage, setIsAnalyzingImage] = useState(false);
  const [imageLoadingStep, setImageLoadingStep] = useState(1);
  const [imageLoadingMessage, setImageLoadingMessage] = useState('Reading & preprocessing image...');
  const [imageError, setImageError] = useState(null);
  const [isDragging, setIsDragging] = useState(false);

  // Universal Analysis Result & Preview State
  const [analysisResult, setAnalysisResult] = useState(null);
  const [showReview, setShowReview] = useState(true); // Default preview expanded
  const [previewMode, setPreviewMode] = useState('interactive'); // 'interactive' | 'clean'

  // --- Handlers for URL Import ---
  const handleAnalyzeUrl = async (targetUrlParam = null) => {
    const targetUrl = (typeof targetUrlParam === 'string' ? targetUrlParam : urlInput).trim();
    if (!targetUrl) {
      showToast('Please enter a webpage URL or pick a sample.', 'warning');
      return;
    }

    const validation = validateClientUrl(targetUrl);
    if (!validation.valid) {
      showToast(validation.error, 'warning');
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineMsg = 'You are offline. Connect to the internet to import songs from webpage URLs.';
      setUrlError(offlineMsg);
      showToast(offlineMsg, 'warning');
      return;
    }

    setIsAnalyzingUrl(true);
    setUrlLoadingStep(1);
    setUrlError(null);
    setAnalysisResult(null);

    // Multi-stage progressive loading steps for thorough, deep AI reconstruction
    const t1 = setTimeout(() => setUrlLoadingStep(2), 1500);
    const t2 = setTimeout(() => setUrlLoadingStep(3), 3500);
    const t3 = setTimeout(() => setUrlLoadingStep(4), 6000);

    try {
      const res = await importSongFromUrl(targetUrl);
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      setIsAnalyzingUrl(false);

      if (res.success && res.song) {
        setUrlError(null);
        setAnalysisResult({
          sourceType: 'url',
          sourceUrl: res.sourceUrl || targetUrl,
          song: res.song,
          warnings: res.warnings || []
        });
        setShowReview(true);
        setPreviewMode('interactive');
        showToast('✓ Webpage analyzed and chords reconstructed!', 'success');
      } else {
        const msg = res.error || 'Failed to extract song from this webpage.';
        setUrlError(msg);
        showToast(msg, 'error');
      }
    } catch (err) {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      console.error(err);
      setIsAnalyzingUrl(false);
      const msg = err.message || 'An error occurred during URL import.';
      setUrlError(msg);
      showToast(msg, 'error');
    }
  };

  const handleUrlPaste = (e) => {
    const pastedText = e.clipboardData?.getData('text');
    if (pastedText && (pastedText.startsWith('http://') || pastedText.startsWith('https://') || pastedText.includes('.'))) {
      const cleaned = pastedText.trim();
      setUrlInput(cleaned);
      setSelectedUrlPreset(null);
      showToast('URL pasted! Initiating Chordex AI extraction...', 'info');
      setTimeout(() => {
        handleAnalyzeUrl(cleaned);
      }, 120);
    }
  };

  const handlePasteClipboardUrl = async () => {
    try {
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          const cleaned = text.trim();
          setUrlInput(cleaned);
          setSelectedUrlPreset(null);
          showToast('URL pasted from clipboard! Analyzing...', 'info');
          handleAnalyzeUrl(cleaned);
        } else {
          showToast('Clipboard is empty or contains no text.', 'warning');
        }
      } else {
        showToast('Please press Ctrl+V inside the box to paste your URL.', 'info');
      }
    } catch {
      showToast('Please press Ctrl+V inside the box to paste your URL.', 'info');
    }
  };

  const handleSelectUrlPreset = (preset) => {
    setSelectedUrlPreset(preset.id);
    setUrlInput(preset.url);
    setAnalysisResult(null);
  };

  // --- Handlers for Smart Paste Text Import ---
  const handleAnalyzeText = async () => {
    const rawContent = textInput.trim();
    if (!rawContent && !selectedTextPreset) {
      showToast('Please paste song chords/lyrics text or pick a sample.', 'warning');
      return;
    }

    setIsAnalyzingText(true);
    setPasteLoadingStep(1);
    setPasteLoadingMessage('Reading and preprocessing chords & lyrics...');
    setAnalysisResult(null);

    // Timers for multi-step progress feedback during reconstruction
    const timer1 = setTimeout(() => {
      setPasteLoadingStep(2);
      setPasteLoadingMessage('Scanning chord patterns & separating attached syllables...');
    }, 500);

    const timer2 = setTimeout(() => {
      setPasteLoadingStep(3);
      setPasteLoadingMessage('Chordex AI reconstructing stanzas, chords & alignments...');
    }, 1300);

    const timer3 = setTimeout(() => {
      setPasteLoadingStep(4);
      setPasteLoadingMessage('Formatting musical sections and preparing song sheet...');
    }, 2200);

    try {
      const res = await restructureSongTextWithChordexAI(
        rawContent,
        { title: textTitle, artist: textArtist },
        selectedTextPreset
      );
      clearTimeout(timer1);
      clearTimeout(timer2);
      clearTimeout(timer3);
      setIsAnalyzingText(false);

      if (res.success && res.song) {
        setAnalysisResult({
          sourceType: 'paste',
          sourceUrl: 'Smart Paste / Clipboard',
          song: res.song,
          warnings: res.warnings || []
        });
        showToast('✓ Chords and lyrics reconstructed with Chordex AI!', 'success');
      } else {
        showToast(res.error || 'Failed to restructure song text.', 'error');
      }
    } catch (err) {
      console.error(err);
      clearTimeout(timer1);
      clearTimeout(timer2);
      clearTimeout(timer3);
      setIsAnalyzingText(false);
      showToast(err.message || 'An error occurred during text analysis.', 'error');
    }
  };

  const handleSelectTextPreset = (preset) => {
    setSelectedTextPreset(preset.id);
    setTextInput(preset.rawText);
    setTextTitle(preset.title.split(' (')[0]);
    setAnalysisResult(null);
  };

  // --- Handoff from Tavily Internet Search to existing Import from URL pipeline ---
  const handleSelectInternetUrl = (candidate) => {
    if (!candidate?.url) return;
    setActiveTab('url');
    setUrlInput(candidate.url);
    setSelectedUrlPreset(null);
    setUrlError(null);
    setAnalysisResult(null);
    showToast(`Selected ${candidate.domain || 'source'} — extracting chords from URL...`, 'info');
    handleAnalyzeUrl(candidate.url);
  };

  // --- Handlers for Image / Vision Import ---
  const handleFile = (file) => {
    if (!file) return;
    const validation = validateImageFile(file);
    if (!validation.valid) {
      showToast(validation.error, 'warning');
      return;
    }

    setImageFile(file);
    setImageError(null);
    setAnalysisResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      setImagePreview(reader.result);
      setSelectedImagePreset(null);
    };
    reader.onerror = () => {
      showToast('Failed to read the selected image file.', 'error');
    };
    reader.readAsDataURL(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFile(e.dataTransfer.files[0]);
    }
  };

  const handleRemoveImage = () => {
    setImageFile(null);
    setImagePreview(null);
    setImageError(null);
    setAnalysisResult(null);
  };

  const handleAnalyzeImage = async () => {
    if (!imagePreview && !selectedImagePreset) {
      showToast('Please select or upload an image to analyze.', 'warning');
      return;
    }

    if (!selectedImagePreset && typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineMsg = 'You are offline. Connect to the internet to analyze chord sheet images with Gemini Vision.';
      setImageError(offlineMsg);
      showToast(offlineMsg, 'warning');
      return;
    }

    setIsAnalyzingImage(true);
    setImageLoadingStep(1);
    setImageLoadingMessage('Reading & preprocessing chord sheet image...');
    setImageError(null);
    setAnalysisResult(null);

    const timer1 = setTimeout(() => {
      setImageLoadingStep(2);
      setImageLoadingMessage('Chordex Vision AI scanning musical symbols & text lines...');
    }, 1200);

    const timer2 = setTimeout(() => {
      setImageLoadingStep(3);
      setImageLoadingMessage('Detecting chords, key signature & lyric alignment...');
    }, 3200);

    const timer3 = setTimeout(() => {
      setImageLoadingStep(4);
      setImageLoadingMessage('Synthesizing song structure & preparing chord sheet...');
    }, 5500);

    try {
      const res = await parseSongFromImage(imageFile || imagePreview, selectedImagePreset);
      clearTimeout(timer1);
      clearTimeout(timer2);
      clearTimeout(timer3);
      setIsAnalyzingImage(false);

      if (res.success && res.song) {
        setImageError(null);
        setAnalysisResult({
          sourceType: 'image',
          sourceUrl: 'Screenshot Upload',
          chordexData: res.chordexData,
          song: res.song,
          warnings: []
        });
        showToast('✓ Chordex AI image analysis complete!', 'success');
      } else {
        const msg = res.error || 'AI analysis failed. Please try a clearer screenshot.';
        setImageError(msg);
        showToast(msg, 'error');
      }
    } catch (err) {
      console.error(err);
      clearTimeout(timer1);
      clearTimeout(timer2);
      clearTimeout(timer3);
      setIsAnalyzingImage(false);
      const msg = err.message || 'An error occurred during AI analysis.';
      setImageError(msg);
      showToast(msg, 'error');
    }
  };

  // --- Common Handlers ---
  const handleImportToEditor = () => {
    if (!analysisResult?.song) return;
    const { capo: _dropCapo, sourceUrl: _dropUrl, ...schemaSafeSong } = analysisResult.song;
    navigate('/add-song', { state: { prefilledSong: schemaSafeSong } });
  };

  const handleReset = () => {
    setAnalysisResult(null);
    setUrlInput('');
    setUrlError(null);
    setSelectedUrlPreset(null);
    setTextInput('');
    setTextTitle('');
    setTextArtist('');
    setSelectedTextPreset(null);
    setImageFile(null);
    setImagePreview(null);
    setImageError(null);
    setSelectedImagePreset(null);
  };

  const handleDownloadJSON = () => {
    if (!analysisResult?.song) return;
    exportJsonFile(analysisResult.song, `${analysisResult.song.title || 'imported_song'}.json`);
    showToast('Song JSON downloaded', 'info');
  };

  return (
    <div className="import-song-page">
      {/* Top Header */}
      <div className="import-header">
        <div className="import-header-icon">
          {activeTab === 'url' ? <Globe size={28} /> : activeTab === 'paste' ? <ClipboardPaste size={28} /> : <Sparkles size={28} />}
        </div>
        <h1 className="import-title">
          {activeTab === 'url'
            ? 'Import from Webpage URL'
            : activeTab === 'paste'
              ? 'Smart Paste & Chord Restructuring'
              : 'Chordex AI Vision Import'}
        </h1>
        <p className="import-subtitle">
          {activeTab === 'url'
            ? 'Paste any webpage containing song lyrics and chords. Chordician will safely extract the music, align chord positions, and prepare it for your editor.'
            : activeTab === 'paste'
              ? 'Paste messy chord-and-lyrics text from WhatsApp, websites, PDFs, or notes. Chordex AI will intelligently separate attached chords, align them above lyrics, and format sections.'
              : 'Import chords & lyrics from screenshot photos using Google Gemini Vision. Chords are visually positioned above their corresponding lyric lines.'}
        </p>
      </div>

      {/* Segmented Tab Bar & Internet Import Action */}
      {!analysisResult && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '24px' }}>
          <div className="import-tab-bar" role="tablist" style={{ marginBottom: 0, flex: '1 1 auto' }}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'url'}
              className={`import-tab-btn ${activeTab === 'url' ? 'active' : ''}`}
              onClick={() => { setActiveTab('url'); setAnalysisResult(null); }}
            >
              <Globe size={18} />
              <span>Import from URL</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'paste'}
              className={`import-tab-btn ${activeTab === 'paste' ? 'active' : ''}`}
              onClick={() => { setActiveTab('paste'); setAnalysisResult(null); }}
            >
              <ClipboardPaste size={18} />
              <span>Smart Paste</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'image'}
              className={`import-tab-btn ${activeTab === 'image' ? 'active' : ''}`}
              onClick={() => { setActiveTab('image'); setAnalysisResult(null); }}
            >
              <Sparkles size={18} />
              <span>AI Vision (Screenshot)</span>
            </button>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setIsInternetModalOpen(true)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '42px' }}
          >
            <Globe size={16} />
            <span>Import from Internet</span>
          </button>
        </div>
      )}

      {/* --- TAB 1: IMPORT FROM URL --- */}
      {activeTab === 'url' && !analysisResult && (
        <div className="card import-card import-card-url">
          <div className="import-section-header">
            <div className="import-section-icon-badge">
              <Globe size={22} />
            </div>
            <div>
              <h2 className="import-section-title">
                Enter Webpage URL
              </h2>
              <p className="import-section-subtitle">
                Paste any link containing song lyrics and chords (worship charts, blogs, tabs).
              </p>
            </div>
          </div>

          <div className="url-input-container-premium">
            <div className="url-input-box-glow">
              <div className="url-input-icon-glow">
                <Globe size={20} />
              </div>
              <input
                type="url"
                className="url-input-field-premium"
                placeholder="https://tamilchristiansongs.in/tamil/chords/maravaamal-ninaiththeeraiyaa/"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  setSelectedUrlPreset(null);
                }}
                onPaste={handleUrlPaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isAnalyzingUrl) {
                    e.preventDefault();
                    handleAnalyzeUrl();
                  }
                }}
                disabled={isAnalyzingUrl}
              />
              <div className="url-input-actions-inside">
                {!urlInput && (
                  <button
                    type="button"
                    className="url-paste-quick-btn"
                    onClick={handlePasteClipboardUrl}
                    title="Paste URL from Clipboard (Ctrl+V)"
                    disabled={isAnalyzingUrl}
                  >
                    <ClipboardPaste size={14} />
                    <span>Paste</span>
                    <span className="url-paste-kbd">Ctrl+V</span>
                  </button>
                )}
                {urlInput && (
                  <button
                    type="button"
                    className="url-input-clear-btn"
                    onClick={() => { setUrlInput(''); setSelectedUrlPreset(null); }}
                    aria-label="Clear URL"
                    disabled={isAnalyzingUrl}
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
              <button
                type="button"
                className="url-submit-btn-premium"
                onClick={() => handleAnalyzeUrl()}
                disabled={isAnalyzingUrl || (!urlInput.trim() && !selectedUrlPreset)}
              >
                {isAnalyzingUrl ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    <span>Analyzing...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={18} />
                    <span>Analyze URL</span>
                  </>
                )}
              </button>
            </div>

            {/* Supported Sites & Formats Ribbon */}
            <div className="url-supported-platforms-bar">
              <span className="url-supported-label">Supported:</span>
              <span className="url-platform-chip">✝️ Tamil & Hindi Worship</span>
              <span className="url-platform-chip">🎵 Ultimate Guitar</span>
              <span className="url-platform-chip">🎼 Hymnary & PraiseCharts</span>
              <span className="url-platform-chip">🎸 Chordify & Web Tabs</span>
              <span className="url-platform-chip">🌐 Any Chord Blog</span>
            </div>
          </div>

          {/* URL Extraction Error Banner with Tavily Re-Pick Action */}
          {urlError && !isAnalyzingUrl && (
            <div
              style={{
                padding: '14px 16px',
                backgroundColor: 'rgba(239, 68, 68, 0.1)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                borderRadius: 'var(--radius-md)',
                marginBottom: '18px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', color: '#ef4444' }}>
                <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
                <div style={{ minWidth: 0 }}>
                  <strong style={{ fontSize: '0.92rem' }}>Could not extract chord chart from this URL</strong>
                  <p style={{ margin: '3px 0 0', fontSize: '0.84rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                    {urlError}
                  </p>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', paddingLeft: '28px' }}>
                {internetSearchResults.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setIsInternetModalOpen(true)}
                  >
                    <Globe size={14} />
                    <span>Choose Another Search Result</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setActiveTab('paste')}
                >
                  <ClipboardPaste size={14} />
                  <span>Paste Manually in Smart Paste</span>
                </button>
              </div>
            </div>
          )}

          {/* Active URL Loading Status Card with Musical Scan */}
          {isAnalyzingUrl && (
            <MusicalScanLoader
              modeTitle="CHORDEX AI URL PARSER"
              currentStep={urlLoadingStep}
              message={
                urlLoadingStep === 1 ? 'Connecting & Fetching Webpage...' :
                  urlLoadingStep === 2 ? 'Scanning & Extracting Lyric & Chord Blocks...' :
                    urlLoadingStep === 3 ? 'Restructuring Chord Alignment with Chordex AI...' :
                      'Synthesizing Song Structure & Key...'
              }
              targetInfo={urlInput || 'Selected sample chord sheet'}
            />
          )}

          {/* Sample URL Presets */}
          <div className="import-preset-section">
            <label className="form-label">
              Or test with sample chord chart URLs:
            </label>
            <div className="import-preset-grid">
              {SAMPLE_URL_PRESETS.map((preset) => {
                const isSelected = selectedUrlPreset === preset.id;
                return (
                  <div
                    key={preset.id}
                    onClick={() => handleSelectUrlPreset(preset)}
                    className={`import-preset-card ${isSelected ? 'selected' : ''}`}
                    role="button"
                    tabIndex={0}
                  >
                    <div className="import-preset-card-header">
                      <strong className="import-preset-name">
                        {preset.title}
                      </strong>
                      {isSelected && <CheckCircle2 size={16} style={{ color: 'var(--color-primary)' }} />}
                    </div>
                    <p className="import-preset-desc">
                      {preset.description}
                    </p>
                    <span className="import-preset-url-badge">
                      <ExternalLink size={12} />
                      {new URL(preset.url).hostname}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* --- TAB 2: SMART PASTE TEXT --- */}
      {activeTab === 'paste' && !analysisResult && (
        <div className="card import-card">
          <div className="import-section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h2 className="import-section-title">
                <ClipboardPaste size={20} style={{ color: 'var(--color-primary)' }} />
                Paste Chords & Lyrics Text
              </h2>
              <p className="import-section-subtitle">
                Paste raw chords sheet text. Chordex AI separates attached chords (e.g. <code>DmMaravaamal</code>), reconstructs horizontal alignments, and detects sections.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setIsInternetModalOpen(true)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}
            >
              <Globe size={16} style={{ color: 'var(--color-primary)' }} />
              <span>Import from Internet</span>
            </button>
          </div>

          <div className="smart-paste-wrapper">
            <textarea
              id="smart-paste-textarea"
              name="smartPasteContent"
              className="smart-paste-textarea"
              rows={8}
              enterKeyHint="enter"
              inputMode="text"
              wrap="soft"
              autoCapitalize="sentences"
              autoCorrect="off"
              spellCheck={false}
              placeholder={`Paste your song text here. Examples:\n\nDmMaravaamal NinaiththeeraiyaaAmA#Manathaara NanCRi Solvaen-2\nor\n[Dm]Maravaamal [Am]Ninaiththeeraiyaa [A#]Manathaara [C]Nanri Solvaen\nor\nDm                   Am\nMaravaamal Ninaiththeeraiyaa`}
              value={textInput}
              onChange={(e) => {
                setTextInput(e.target.value);
                setSelectedTextPreset(null);
              }}
              onKeyDown={(e) => {
                // Ensure Enter creates a normal new line and prevents bubbling to parent forms/handlers
                if (e.key === 'Enter') {
                  e.stopPropagation();
                }
              }}
              disabled={isAnalyzingText}
            />

            <div className="smart-paste-meta-row">
              <div className="smart-paste-field-group">
                <label className="form-label" htmlFor="paste-title">Song Title (Optional)</label>
                <input
                  id="paste-title"
                  type="text"
                  className="form-input"
                  placeholder="e.g. Maravaamal Ninaiththeeraiyaa"
                  value={textTitle}
                  onChange={(e) => setTextTitle(e.target.value)}
                  disabled={isAnalyzingText}
                />
              </div>
              <div className="smart-paste-field-group">
                <label className="form-label" htmlFor="paste-artist">Artist (Optional)</label>
                <input
                  id="paste-artist"
                  type="text"
                  className="form-input"
                  placeholder="e.g. Fr. Berchmans"
                  value={textArtist}
                  onChange={(e) => setTextArtist(e.target.value)}
                  disabled={isAnalyzingText}
                />
              </div>
              <div className="smart-paste-btn-group">
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  style={{ width: '100%', minHeight: '44px', justifyContent: 'center', whiteSpace: 'nowrap' }}
                  onClick={handleAnalyzeText}
                  disabled={isAnalyzingText || (!textInput.trim() && !selectedTextPreset)}
                >
                  {isAnalyzingText ? (
                    <>
                      <Loader2 size={18} className="animate-spin" />
                      <span>Reconstructing...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={18} />
                      <span>Restructure with Chordex</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Smart Paste Loading with Musical Scan */}
            {isAnalyzingText && (
              <MusicalScanLoader
                modeTitle="CHORDEX SMART PASTER"
                currentStep={pasteLoadingStep}
                message={pasteLoadingMessage}
                targetInfo={textTitle ? `${textTitle} (${textInput.length} chars)` : `${textInput.length} characters pasted`}
              />
            )}
          </div>

          {/* Sample Text Presets */}
          <div className="import-preset-section" style={{ marginTop: '24px' }}>
            <label className="form-label">
              Or test with sample raw chord sheets:
            </label>
            <div className="import-preset-grid">
              {SAMPLE_TEXT_PRESETS.map((preset) => {
                const isSelected = selectedTextPreset === preset.id;
                return (
                  <div
                    key={preset.id}
                    onClick={() => handleSelectTextPreset(preset)}
                    className={`import-preset-card ${isSelected ? 'selected' : ''}`}
                    role="button"
                    tabIndex={0}
                  >
                    <div className="import-preset-card-header">
                      <strong className="import-preset-name">
                        {preset.title}
                      </strong>
                      {isSelected && <CheckCircle2 size={16} style={{ color: 'var(--color-primary)' }} />}
                    </div>
                    <p className="import-preset-desc">
                      {preset.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* --- TAB 2: CHORDEX AI VISION (IMAGE) --- */}
      {activeTab === 'image' && !analysisResult && (
        <div className="card import-dropzone-card">
          {!imagePreview ? (
            <div
              onDrop={handleDrop}
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={() => setIsDragging(false)}
              className={`import-dropzone ${isDragging ? 'is-dragging' : ''}`}
              onClick={() => document.getElementById('image-upload-input').click()}
              role="button"
              tabIndex={0}
            >
              <input
                id="image-upload-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                style={{ display: 'none' }}
                onChange={(e) => handleFile(e.target.files[0])}
              />
              <UploadCloud size={46} className="import-upload-icon" />
              <h3 className="import-dropzone-title">
                Upload Chord Sheet Screenshot
              </h3>
              <p className="import-dropzone-subtitle">
                Supports PNG, JPG, JPEG, WEBP or camera photos
              </p>
              <button type="button" className="btn btn-secondary import-browse-btn">
                <ImageIcon size={16} />
                Choose Image File
              </button>
            </div>
          ) : (
            <div className="import-preview-wrapper">
              <img
                src={imagePreview}
                alt="Chord sheet preview"
                className="import-preview-img"
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm import-remove-btn"
                onClick={handleRemoveImage}
                title="Remove image"
              >
                <X size={16} />
                Change Image
              </button>
            </div>
          )}

          {/* Preset Sample Selector */}
          <div className="import-preset-section">
            <label className="form-label">
              Or test with sample screenshot charts:
            </label>
            <div className="import-preset-grid">
              {DEMO_PRESETS.map((preset) => {
                const isSelected = selectedImagePreset === preset.id && !imagePreview;
                return (
                  <div
                    key={preset.id}
                    onClick={() => {
                      setSelectedImagePreset(preset.id);
                      setImagePreview(null);
                      setImageFile(null);
                      setImageError(null);
                      setAnalysisResult(null);
                    }}
                    className={`import-preset-card ${isSelected ? 'selected' : ''}`}
                    role="button"
                    tabIndex={0}
                  >
                    <div className="import-preset-card-header">
                      <strong className="import-preset-name">
                        {preset.name}
                      </strong>
                      {isSelected && <CheckCircle2 size={16} style={{ color: 'var(--color-primary)' }} />}
                    </div>
                    <p className="import-preset-desc">
                      {preset.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="import-action-bar">
            <button
              type="button"
              className="btn btn-primary btn-lg import-submit-btn"
              onClick={handleAnalyzeImage}
              disabled={isAnalyzingImage || (!imagePreview && !selectedImagePreset)}
            >
              {isAnalyzingImage ? (
                <>
                  <Loader2 size={20} className="animate-spin" />
                  <span>Analyzing with Gemini Vision...</span>
                </>
              ) : (
                <>
                  <Sparkles size={20} />
                  <span>Analyze with Chordex</span>
                </>
              )}
            </button>
          </div>

          {/* Vision AI Loading with Musical Scan */}
          {isAnalyzingImage && (
            <MusicalScanLoader
              modeTitle="CHORDEX AI VISION"
              currentStep={imageLoadingStep}
              message={imageLoadingMessage}
              targetInfo={imageFile ? imageFile.name : selectedImagePreset ? 'Sample Chord Sheet Image' : 'Uploaded Image'}
            />
          )}

          {/* Inline Image Analysis Error Banner */}
          {!isAnalyzingImage && imageError && (
            <div className="import-warning-banner" role="alert" style={{ marginTop: '14px' }}>
              <AlertTriangle size={18} className="text-warning flex-shrink-0" />
              <div style={{ flex: 1 }}>
                <strong>Image Analysis Error:</strong> {imageError}
              </div>
            </div>
          )}
        </div>
      )}

      {/* --- UNIVERSAL IMPORT PREVIEW --- */}
      {analysisResult && (
        <div className="card import-preview-card" style={{ animation: 'modalFadeIn var(--transition-normal)' }}>
          {/* Header */}
          <div className="import-preview-header">
            <div className="import-preview-title-col">
              <div className="import-preview-success-badge">
                <Check size={20} />
              </div>
              <div>
                <div className="import-preview-badge-row">
                  <span className="import-source-badge">
                    {analysisResult.sourceType === 'url' ? (
                      <>
                        <Globe size={13} /> Webpage Import
                      </>
                    ) : analysisResult.sourceType === 'paste' ? (
                      <>
                        <ClipboardPaste size={13} /> Smart Paste
                      </>
                    ) : (
                      <>
                        <Sparkles size={13} /> Chordex AI Vision
                      </>
                    )}
                  </span>
                  <KeyBadge songKey={analysisResult.song.originalKey || 'C'} />
                  <select
                    aria-label="Edit song key"
                    value={ALL_KEYS.includes(analysisResult.song.originalKey) ? analysisResult.song.originalKey : 'C'}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      setAnalysisResult((prev) =>
                        prev ? { ...prev, song: { ...prev.song, originalKey: nextKey } } : prev
                      );
                    }}
                    className="form-select"
                    style={{
                      width: 'auto',
                      minWidth: '72px',
                      padding: '2px 8px',
                      fontSize: '0.78rem',
                      height: '26px'
                    }}
                  >
                    {ALL_KEYS.map((k) => (
                      <option key={k} value={k}>Key: {k}</option>
                    ))}
                  </select>
                  {analysisResult.song.capo && (
                    <span className="badge badge-category">
                      Capo {analysisResult.song.capo}
                    </span>
                  )}
                  {analysisResult.song.style?.name && (
                    <span className="badge badge-style">
                      <Sliders size={11} />
                      {analysisResult.song.style.name}
                    </span>
                  )}
                </div>
                <h2 className="import-preview-song-title">
                  {analysisResult.song.title}
                </h2>
                <p className="import-preview-artist">
                  {analysisResult.song.artist || 'Unknown Artist'}
                  {analysisResult.sourceUrl && analysisResult.sourceType === 'url' && (
                    <a
                      href={analysisResult.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="import-preview-url-tag"
                      style={{ marginLeft: '6px', color: 'var(--color-primary)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                    >
                      <span>• {(() => {
                        try { return new URL(analysisResult.sourceUrl).hostname; } catch { return analysisResult.sourceUrl; }
                      })()}</span>
                      <ExternalLink size={11} />
                    </a>
                  )}
                </p>
              </div>
            </div>

            <div className="import-preview-header-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleReset}
                title="Import another song"
              >
                <RotateCcw size={15} />
                <span>Import Another</span>
              </button>
            </div>
          </div>

          {/* Statistics summary */}
          <div className="import-stats-grid">
            <div className="import-stat-item">
              <span className="import-stat-label">Sections</span>
              <strong className="import-stat-value">{analysisResult.song.sections?.length || 0}</strong>
            </div>
            <div className="import-stat-item">
              <span className="import-stat-label">Total Rows</span>
              <strong className="import-stat-value">
                {analysisResult.song.sections?.reduce((acc, s) => acc + (s.rows?.length || 0), 0) || 0}
              </strong>
            </div>
            <div className="import-stat-item">
              <span className="import-stat-label">Chord Rows</span>
              <strong className="import-stat-value">
                {analysisResult.song.sections?.reduce((acc, s) =>
                  acc + (s.rows?.filter(r => r.type === 'chords' && r.content.trim())?.length || 0), 0) || 0}
              </strong>
            </div>
          </div>

          {/* Warnings Banner if any */}
          {analysisResult.warnings?.length > 0 && (
            <div className="import-warning-banner">
              <AlertTriangle size={18} className="text-warning flex-shrink-0" />
              <div>
                <strong>Notice:</strong> {analysisResult.warnings.join(' ')}
              </div>
            </div>
          )}

          {/* Action Row */}
          <div className="import-bottom-actions">
            <div className="import-left-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowReview(!showReview)}
              >
                {showReview ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                <span>{showReview ? 'Hide Chord Chart' : 'Review Chord Chart'}</span>
              </button>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleDownloadJSON}
                title="Export raw JSON"
              >
                <Download size={15} />
                <span className="hide-extra-small">Export JSON</span>
              </button>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-lg import-to-editor-btn"
              onClick={handleImportToEditor}
            >
              <span>Import into Editor</span>
              <ArrowRight size={18} />
            </button>
          </div>

          {/* Live Section Viewer / Interactive Linked Editor Preview */}
          {showReview && (
            <div className="import-sheet-preview">
              <div className="import-sheet-preview-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Music size={16} style={{ color: 'var(--color-primary)' }} />
                  <span>Reconstructed Chord Sheet Preview</span>
                </div>

                <div className="view-mode-toggle-group">
                  <button
                    type="button"
                    className={`btn btn-xs ${previewMode === 'interactive' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setPreviewMode('interactive')}
                    title="Interactive linked lyrics and chords editor (Press Enter to split lines)"
                  >
                    <Edit3 size={12} />
                    <span>Interactive Editor</span>
                  </button>
                  <button
                    type="button"
                    className={`btn btn-xs ${previewMode === 'clean' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setPreviewMode('clean')}
                    title="Clean formatted songbook view"
                  >
                    <Eye size={12} />
                    <span>Clean View</span>
                  </button>
                </div>
              </div>

              {previewMode === 'interactive' ? (
                <LinkedChordPreviewEditor
                  song={analysisResult.song}
                  onSongChange={(updatedSong) =>
                    setAnalysisResult((prev) => ({ ...prev, song: updatedSong }))
                  }
                />
              ) : (
                <div className="import-sections-list">
                  {analysisResult.song.sections.map((section, idx) => (
                    <SectionViewer key={section.id || idx} section={section} />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Internet Search & Import Modal */}
      <ImportInternetModal
        isOpen={isInternetModalOpen}
        onClose={() => setIsInternetModalOpen(false)}
        onSelectUrlResult={handleSelectInternetUrl}
        searchQuery={internetSearchQuery}
        onSearchQueryChange={setInternetSearchQuery}
        searchResults={internetSearchResults}
        onSearchResultsChange={setInternetSearchResults}
      />
    </div>
  );
}
