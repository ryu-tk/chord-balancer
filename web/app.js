// --- Global State ---
const synth = new SynthCore(44100);
let audioCtx = null;
let scriptNode = null;
let analyserNode = null;
let isEngineReady = false;
let currentFreq = 0.0;
let activeKeyEl = null;

// Audio Configuration
const SAMPLE_RATE = 44100;
const BUFFER_SIZE = 1024;

// Oscilloscope History Buffer
const waveHistory = new Float32Array(4096);
let waveHistoryIdx = 0;

// Interactive Oscilloscope Scroll & Zoom configurations
let waveTimeSpan = 20; // in milliseconds (ms)
let waveOffset = 0;    // scroll offset in milliseconds (ms)

// Interactive FFT Spectrum Scroll & Zoom configurations
let specFreqMin = 0;    // Minimum frequency in Hz
let specFreqMax = 4000; // Maximum frequency in Hz

// Drag and drop zoom mouse tracking
let isDraggingWave = false;
let isDraggingSpec = false;
let lastMouseX = 0;

// Keep track of which key is physically pressed down
let isHoldEnabled = false;

// Sequential notes from C4 to C5 exactly matching ui.py logic
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function getFreq(n) {
    // n=0 is C4 (middle C, ~261.63Hz)
    return 440.0 * Math.pow(2.0, (n - 9) / 12.0);
}

// --- Initialization ---
window.addEventListener('DOMContentLoaded', () => {
    setupPianoDOM();
    loadEngine();
});

// --- Create Piano Keys in DOM (Sequential sequential layout side-by-side matching PyQt) ---
function setupPianoDOM() {
    const keyboard = document.getElementById('piano-keyboard');
    keyboard.innerHTML = '';

    // Create 13 sequential keys from C4 (0) to C5 (12)
    for (let i = 0; i < 13; i++) {
        const name = NOTE_NAMES[i % 12];
        const octave = 4 + Math.floor(i / 12);
        const label = `${name}${octave}`;
        const freq = getFreq(i);
        const isBlack = name.includes('#');

        const keyEl = document.createElement('div');
        keyEl.classList.add(isBlack ? 'black-key' : 'white-key');
        keyEl.dataset.freq = freq;
        keyEl.dataset.note = label;
        keyEl.innerText = label;

        // Interaction bindings
        keyEl.addEventListener('mousedown', () => playNote(keyEl));
        keyEl.addEventListener('touchstart', (e) => {
            e.preventDefault();
            playNote(keyEl);
        });

        keyboard.appendChild(keyEl);
    }

    // Global release trigger
    window.addEventListener('mouseup', releaseNote);
    window.addEventListener('touchend', releaseNote);
}

// --- Initialize Engine ---
function loadEngine() {
    // Populate waveform choices dynamically
    populateWaveformDropdowns();
    
    // Setup control listeners
    setupControls();

    // Setup visualizer UI and Canvas event listeners early
    setupVisualizerCanvases();

    // Switch directly to main UI when ready
    const overlay = document.getElementById('loading-overlay');
    if (overlay) overlay.classList.remove('active');
}

// --- Fetch Waveforms from SynthCore ---
function populateWaveformDropdowns() {
    const waveforms = synth.getWaveforms();

    const dropdowns = [
        document.getElementById('v0-wave'),
        document.getElementById('v1-wave'),
        document.getElementById('v2-wave'),
        document.getElementById('v3-wave')
    ];

    dropdowns.forEach((dd, index) => {
        dd.innerHTML = '';
        waveforms.forEach(w => {
            const opt = document.createElement('option');
            opt.value = w;
            opt.innerText = w;
            dd.appendChild(opt);
        });
        
        // Select standard presets
        dd.value = 'sine'; // All voices default: sine
    });
}

// --- Event Listeners for UI Sliders and Toggles ---
function setupControls() {
    // Sliders
    const masterVolSlider = document.getElementById('master-volume');
    const masterVolVal = document.getElementById('master-vol-val');
    masterVolSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value) / 100;
        masterVolVal.innerText = `Master Volume: ${e.target.value}%`;
        synth.setMasterVolume(val);
    });

    const voiceSliders = [
        { id: 'v0-vol', valId: 'v0-vol-val', index: 0 },
        { id: 'v1-vol', valId: 'v1-vol-val', index: 1 },
        { id: 'v2-vol', valId: 'v2-vol-val', index: 2 },
        { id: 'v3-vol', valId: 'v3-vol-val', index: 3 }
    ];

    voiceSliders.forEach(vs => {
        const slider = document.getElementById(vs.id);
        const valEl = document.getElementById(vs.valId);
        slider.addEventListener('input', (e) => {
            valEl.innerText = `Vol: ${e.target.value}%`;
            updateVoiceParameters(vs.index);
        });
    });

    // Waveform Dropdowns
    const voiceWaves = ['v0-wave', 'v1-wave', 'v2-wave', 'v3-wave'];
    voiceWaves.forEach((vwId, index) => {
        document.getElementById(vwId).addEventListener('change', () => {
            updateVoiceParameters(index);
        });
    });

    // Checkboxes
    document.getElementById('chk-minor').addEventListener('change', (e) => {
        synth.setMinor(e.target.checked);
    });

    document.getElementById('chk-7th').addEventListener('change', (e) => {
        const isChecked = e.target.checked;
        synth.set7th(isChecked);
        const voice3Card = document.getElementById('voice-3');
        if (isChecked) {
            voice3Card.removeAttribute('disabled');
        } else {
            voice3Card.setAttribute('disabled', 'true');
        }
    });

    document.getElementById('chk-hold').addEventListener('change', (e) => {
        isHoldEnabled = e.target.checked;
        if (!isHoldEnabled && currentFreq > 0) {
            silenceSynth();
        }
    });

    document.getElementById('chk-equal').addEventListener('change', (e) => {
        synth.setEqualTemperament(e.target.checked);
    });

}

function updateVoiceParameters(voiceIdx) {
    const volSlider = document.getElementById(`v${voiceIdx}-vol`);
    const waveDd = document.getElementById(`v${voiceIdx}-wave`);
    const vol = parseFloat(volSlider.value) / 100;
    const wave = waveDd.value;
    synth.setVoiceParams(voiceIdx, vol, wave);
}

// --- Audio Context and Web Audio Playback Setup ---
function ensureAudioInitialized() {
    if (!audioCtx) {
        enableAudioEngine();
    }
}

function enableAudioEngine() {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SAMPLE_RATE });
    scriptNode = audioCtx.createScriptProcessor(BUFFER_SIZE, 0, 1);
    analyserNode = audioCtx.createAnalyser();
    
    analyserNode.fftSize = 8192;
    analyserNode.smoothingTimeConstant = 0.55;

    // Hook up audio processing callback
    scriptNode.onaudioprocess = handleAudioBufferCallback;

    // Connect nodes
    scriptNode.connect(analyserNode);
    analyserNode.connect(audioCtx.destination);

    isEngineReady = true;
    
    // Sync starting states with Python
    syncInitialStatesToPython();

    timeData = new Uint8Array(analyserNode.frequencyBinCount);
    freqData = new Uint8Array(analyserNode.frequencyBinCount);

    // Run high performance 60fps visualizations
    requestAnimationFrame(renderVisualizers);
}

// Ensure first slider configurations match Web parameters perfectly
function syncInitialStatesToPython() {
    const masterVolVal = parseFloat(document.getElementById('master-volume').value) / 100;
    synth.setMasterVolume(masterVolVal);

    for (let i = 0; i < 4; i++) {
        updateVoiceParameters(i);
    }

    synth.setMinor(document.getElementById('chk-minor').checked);
    synth.set7th(document.getElementById('chk-7th').checked);
    synth.setEqualTemperament(document.getElementById('chk-equal').checked);
}

// --- Real-time Audio Callback (The pipeline connecting WASM to Web Audio API) ---
function handleAudioBufferCallback(e) {
    const channelData = e.outputBuffer.getChannelData(0);
    
    // Performance optimization: Skip Pyodide execution entirely if silent
    if (!isEngineReady || currentFreq === 0.0) {
        channelData.fill(0.0);
        // Also zero out the rolling buffer so it goes flat immediately
        for (let i = 0; i < BUFFER_SIZE; i++) {
            waveHistory[(waveHistoryIdx + i) % waveHistory.length] = 0.0;
        }
        waveHistoryIdx = (waveHistoryIdx + BUFFER_SIZE) % waveHistory.length;
        return;
    }

    try {
        // Fetch float samples from JS core
        const jsBlock = synth.generateBlock(BUFFER_SIZE);
        
        // Copy samples to browser speakers buffer and oscilloscope history
        for (let i = 0; i < BUFFER_SIZE; i++) {
            const val = jsBlock[i];
            channelData[i] = val;
            waveHistory[(waveHistoryIdx + i) % waveHistory.length] = val;
        }
        waveHistoryIdx = (waveHistoryIdx + BUFFER_SIZE) % waveHistory.length;
    } catch (err) {
        console.error("Execution error inside audio thread:", err);
        channelData.fill(0.0);
    }
}

// --- Keyboard Interaction Logic ---
function playNote(keyEl) {
    ensureAudioInitialized();

    // Clear old active styles
    if (activeKeyEl && activeKeyEl !== keyEl) {
        activeKeyEl.classList.remove('active');
    }

    activeKeyEl = keyEl;
    activeKeyEl.classList.add('active');

    currentFreq = parseFloat(keyEl.dataset.freq);
    
    // Update JS synthesis pitch root
    synth.setRootFreq(currentFreq);
}

function releaseNote() {
    if (isHoldEnabled || !activeKeyEl) return;
    
    silenceSynth();
}

function silenceSynth() {
    if (activeKeyEl) {
        activeKeyEl.classList.remove('active');
        activeKeyEl = null;
    }
    currentFreq = 0.0;
    synth.setRootFreq(0.0);
}

// --- High-Performance HTML5 Canvas Plot Visualizers ---
let waveCanvas, waveCtx, specCanvas, specCtx, specgCanvas, specgCtx, specgAxisCanvas, specgAxisCtx;
let timeData, freqData;

function setupVisualizerCanvases() {
    waveCanvas = document.getElementById('waveform-canvas');
    waveCtx = waveCanvas.getContext('2d');
    
    specCanvas = document.getElementById('spectrum-canvas');
    specCtx = specCanvas.getContext('2d');

    specgCanvas = document.getElementById('spectrogram-canvas');
    specgCtx = specgCanvas.getContext('2d');

    specgAxisCanvas = document.getElementById('spectrogram-axis-canvas');
    if (specgAxisCanvas) {
        specgAxisCtx = specgAxisCanvas.getContext('2d');
    }

    // Setup interactive switcher tabs for portrait view
    setupPlotTabs();

    // Setup mouse & touch interactions for scroll and zoom
    setupCanvasInteractions();

    resizeCanvases();
    window.addEventListener('resize', resizeCanvases);
}

function setupPlotTabs() {
    const tabs = document.querySelectorAll('.plot-tab');
    const cards = [
        document.getElementById('plot-card-0'),
        document.getElementById('plot-card-1'),
        document.getElementById('plot-card-2')
    ];

    // Set initial active state: only the first plot (Waveform) and first tab are active
    tabs.forEach((t, i) => {
        if (i === 0) {
            t.classList.add('active');
            cards[i].classList.add('active');
        } else {
            t.classList.remove('active');
            cards[i].classList.remove('active');
        }
    });

    tabs.forEach((tab, index) => {
        // Handle clicks
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            cards.forEach(c => c.classList.remove('active'));

            tab.classList.add('active');
            const plotIdx = parseInt(tab.dataset.plot);
            cards[plotIdx].classList.add('active');

            // Instantly re-scale visualizer canvases to fit new parent sizes
            resizeCanvases();
        });
    });
}

function resizeCanvases() {
    // Read physical bounding rect to resize the canvas resolution
    waveCanvas.width = waveCanvas.parentElement.clientWidth;
    waveCanvas.height = waveCanvas.parentElement.clientHeight;
    
    specCanvas.width = specCanvas.parentElement.clientWidth;
    specCanvas.height = specCanvas.parentElement.clientHeight;

    // Spectrogram has a fixed native drawing dimension 100x512 matching PyQt size, GPU scales it up smoothly
    specgCanvas.width = 100;
    specgCanvas.height = 512;
    
    if (specgAxisCanvas) {
        specgAxisCanvas.width = specgCanvas.parentElement.clientWidth;
        specgAxisCanvas.height = specgCanvas.parentElement.clientHeight;
        
        // Initial drawing of the axis to show immediately
        drawSpectrogramAxis();
    }
    
    // Draw initial static state if audio engine is not running yet
    if (!isEngineReady) {
        renderVisualizers();
    }
}

// --- Dynamic Canvas Click, Drag & Touch Interactions for Zoom & Scroll ---
function setupCanvasInteractions() {
    // --- Mouse Drag Scroll ---
    waveCanvas.addEventListener('mousedown', e => {
        isDraggingWave = true;
        lastMouseX = e.clientX;
    });
    
    specCanvas.addEventListener('mousedown', e => {
        isDraggingSpec = true;
        lastMouseX = e.clientX;
    });

    window.addEventListener('mousemove', e => {
        if (isDraggingWave) {
            const dx = e.clientX - lastMouseX;
            lastMouseX = e.clientX;
            const msPerPixel = waveTimeSpan / waveCanvas.width;
            waveOffset += dx * msPerPixel * 1.5;
            waveOffset = Math.max(-100, Math.min(100, waveOffset));
        } else if (isDraggingSpec) {
            const dx = e.clientX - lastMouseX;
            lastMouseX = e.clientX;
            const hzSpan = specFreqMax - specFreqMin;
            const hzPerPixel = hzSpan / specCanvas.width;
            const shift = -dx * hzPerPixel * 1.5;
            
            if (specFreqMin + shift >= 0 && specFreqMax + shift <= SAMPLE_RATE / 2) {
                specFreqMin += shift;
                specFreqMax += shift;
            }
        }
    });

    window.addEventListener('mouseup', () => {
        isDraggingWave = false;
        isDraggingSpec = false;
    });

    // --- Touch Scroll for Mobile ---
    waveCanvas.addEventListener('touchstart', e => {
        if (e.touches.length === 1) {
            isDraggingWave = true;
            lastMouseX = e.touches[0].clientX;
        }
    }, { passive: true });

    specCanvas.addEventListener('touchstart', e => {
        if (e.touches.length === 1) {
            isDraggingSpec = true;
            lastMouseX = e.touches[0].clientX;
        }
    }, { passive: true });

    window.addEventListener('touchmove', e => {
        if (e.touches.length === 1) {
            if (isDraggingWave) {
                const dx = e.touches[0].clientX - lastMouseX;
                lastMouseX = e.touches[0].clientX;
                const msPerPixel = waveTimeSpan / waveCanvas.width;
                waveOffset += dx * msPerPixel * 1.5;
                waveOffset = Math.max(-100, Math.min(100, waveOffset));
            } else if (isDraggingSpec) {
                const dx = e.touches[0].clientX - lastMouseX;
                lastMouseX = e.touches[0].clientX;
                const hzSpan = specFreqMax - specFreqMin;
                const hzPerPixel = hzSpan / specCanvas.width;
                const shift = -dx * hzPerPixel * 1.5;
                if (specFreqMin + shift >= 0 && specFreqMax + shift <= SAMPLE_RATE / 2) {
                    specFreqMin += shift;
                    specFreqMax += shift;
                }
            }
        }
    }, { passive: true });

    window.addEventListener('touchend', () => {
        isDraggingWave = false;
        isDraggingSpec = false;
    });

    // --- Scroll Wheel Zooming (Centered on Mouse/Wheel Position) ---
    waveCanvas.addEventListener('wheel', e => {
        e.preventDefault();
        
        // Find normalized mouse x coordinate inside the plotting area using logical bounding rect and offsetX
        const rect = waveCanvas.getBoundingClientRect();
        const mouseX = e.offsetX;
        
        const padLeft = 60;
        const padRight = 10;
        
        // Map padding from physical coordinate space to logical layout space
        const scaleX = rect.width / waveCanvas.width;
        const logicalPadLeft = padLeft * scaleX;
        const logicalPadRight = padRight * scaleX;
        const logicalPlotWidth = rect.width - logicalPadLeft - logicalPadRight;
        
        const ratio = Math.max(0, Math.min(1, (mouseX - logicalPadLeft) / logicalPlotWidth));
        
        const factor = e.deltaY > 0 ? 1.15 : 0.85;
        
        // Calculate new time span and clamp
        const oldSpan = waveTimeSpan;
        waveTimeSpan = Math.max(2, Math.min(150, waveTimeSpan * factor));
        
        // Shift offset to keep the time value under the cursor locked at the same screen ratio
        const actualFactor = waveTimeSpan / oldSpan;
        waveOffset = waveOffset + ratio * oldSpan * (1 - actualFactor);
        
        // Strictly clamp waveOffset >= 0, because Python synth.get_static_waveform generates wave samples from t=0 onwards
        waveOffset = Math.max(0, Math.min(100, waveOffset));
    }, { passive: false });

    specCanvas.addEventListener('wheel', e => {
        e.preventDefault();
        
        // Find normalized mouse x coordinate inside the plotting area using logical bounding rect and offsetX
        const rect = specCanvas.getBoundingClientRect();
        const mouseX = e.offsetX;
        
        const padLeft = 65;
        const padRight = 10;
        
        // Map padding from physical coordinate space to logical layout space
        const scaleX = rect.width / specCanvas.width;
        const logicalPadLeft = padLeft * scaleX;
        const logicalPadRight = padRight * scaleX;
        const logicalPlotWidth = rect.width - logicalPadLeft - logicalPadRight;
        
        const ratio = Math.max(0, Math.min(1, (mouseX - logicalPadLeft) / logicalPlotWidth));
        
        const factor = e.deltaY > 0 ? 1.15 : 0.85;
        const hzSpan = specFreqMax - specFreqMin;
        
        let newSpan = hzSpan * factor;
        newSpan = Math.max(100, Math.min(SAMPLE_RATE / 2, newSpan));
        
        // Calculate new boundaries locked to the frequency under the cursor
        let newMin = specFreqMin + ratio * hzSpan * (1 - (newSpan / hzSpan));
        let newMax = newMin + newSpan;
        
        // Clamp bounds to [0, SAMPLE_RATE / 2]
        if (newMin < 0) {
            newMin = 0;
            newMax = newSpan;
        } else if (newMax > SAMPLE_RATE / 2) {
            newMax = SAMPLE_RATE / 2;
            newMin = newMax - newSpan;
        }
        
        specFreqMin = newMin;
        specFreqMax = newMax;
    }, { passive: false });

    // --- Double Click Reset to Defaults ---
    waveCanvas.addEventListener('dblclick', () => {
        waveTimeSpan = 20;
        waveOffset = 0;
    });

    specCanvas.addEventListener('dblclick', () => {
        specFreqMin = 0;
        specFreqMax = 4000;
    });
}

function renderVisualizers() {
    if (isEngineReady && analyserNode) {
        requestAnimationFrame(renderVisualizers);

        // Grab latest block data
        analyserNode.getByteTimeDomainData(timeData);
        analyserNode.getByteFrequencyData(freqData);
    }

    // Render components
    drawWaveform();
    drawSpectrum();
    drawSpectrogram();
}

function drawWaveform() {
    const w = waveCanvas.width;
    const h = waveCanvas.height;
    if (w === 0 || h === 0) return;

    waveCtx.fillStyle = '#000000'; // PyQt graph black background
    waveCtx.fillRect(0, 0, w, h);

    const padLeft = 60; // Increased padding to prevent label overlap
    const padRight = 10;
    const padTop = 12;
    const padBottom = 26;
    const plotWidth = w - padLeft - padRight;
    const plotHeight = h - padTop - padBottom;

    if (plotWidth <= 0 || plotHeight <= 0) return;

    // --- 1. Grids and Time Axis (X Axis) ---
    let gridInterval = 5; // ms
    if (waveTimeSpan < 10) gridInterval = 1;
    else if (waveTimeSpan < 25) gridInterval = 5;
    else if (waveTimeSpan < 60) gridInterval = 10;
    else gridInterval = 20;

    // Dynamically adjust gridInterval so we don't have too many labels on narrow screens
    const maxTicks = Math.max(2, Math.floor(plotWidth / 70));
    while ((waveTimeSpan / gridInterval) > maxTicks) {
        if (gridInterval === 1) gridInterval = 5;
        else if (gridInterval === 5) gridInterval = 10;
        else if (gridInterval === 10) gridInterval = 20;
        else if (gridInterval === 20) gridInterval = 50;
        else {
            gridInterval += 50;
        }
    }

    waveCtx.strokeStyle = 'rgba(255, 255, 255, 0.12)'; // High contrast grid line
    waveCtx.lineWidth = 1;
    waveCtx.font = '10px var(--font-mono)';
    waveCtx.fillStyle = '#cbd5e1'; // Highly visible Slate text
    waveCtx.textAlign = 'center';
    waveCtx.textBaseline = 'top';

    const minTime = waveOffset;
    const maxTime = waveOffset + waveTimeSpan;

    const firstTick = Math.ceil(minTime / gridInterval) * gridInterval;
    for (let t = firstTick; t <= maxTime; t += gridInterval) {
        const xNorm = (t - minTime) / waveTimeSpan;
        const x = padLeft + xNorm * plotWidth;

        waveCtx.beginPath();
        waveCtx.moveTo(x, padTop);
        waveCtx.lineTo(x, padTop + plotHeight);
        waveCtx.stroke();

        waveCtx.fillText(`${t.toFixed(0)}ms`, x, padTop + plotHeight + 4);
    }

    // --- 2. Amplitude Axis (Y Axis) ---
    waveCtx.textAlign = 'right';
    waveCtx.textBaseline = 'middle';
    const yTicks = [0.5, 0.25, 0.0, -0.25, -0.5]; // New limits -0.5 to 0.5
    
    yTicks.forEach(tick => {
        const yNorm = (0.5 - tick) / 1.0; // Map -0.5..0.5 to 0..1
        const y = padTop + yNorm * plotHeight;

        waveCtx.beginPath();
        waveCtx.strokeStyle = tick === 0.0 ? 'rgba(255, 255, 255, 0.3)' : 'rgba(255, 255, 255, 0.12)';
        waveCtx.moveTo(padLeft, y);
        waveCtx.lineTo(w - padRight, y);
        waveCtx.stroke();

        waveCtx.fillText(tick.toFixed(2), padLeft - 6, y);
    });

    // --- 3. Slice and plot static stabilized data from engine ---
    const samplesCount = Math.floor((waveTimeSpan / 1000) * SAMPLE_RATE);
    const offsetSamples = Math.floor((waveOffset / 1000) * SAMPLE_RATE);
    const requiredSamples = Math.max(2000, samplesCount + Math.abs(offsetSamples));

    const points = [];
    if (currentFreq > 0.0) {
        try {
            // Retrieve static waveform generated in JS engine for perfect stabilization
            const jsBlock = synth.getStaticWaveform(requiredSamples);
            
            for (let i = 0; i < samplesCount; i++) {
                const idx = i + offsetSamples;
                points.push(jsBlock[idx] || 0.0);
            }
        } catch (err) {
            console.error(err);
            for (let i = 0; i < samplesCount; i++) points.push(0.0);
        }
    } else {
        for (let i = 0; i < samplesCount; i++) {
            points.push(0.0);
        }
    }

    waveCtx.beginPath();
    waveCtx.strokeStyle = '#ffff00'; // Pure PyQtGraph yellow line (pen='y')
    waveCtx.lineWidth = 1.6;

    const sliceWidth = plotWidth / points.length;
    for (let i = 0; i < points.length; i++) {
        const v = points[i]; // -1.0 to 1.0
        const x = padLeft + i * sliceWidth;
        const y = padTop + ((0.5 - v) / 1.0) * plotHeight; // mapped relative to -0.5..0.5 bounds

        if (i === 0) {
            waveCtx.moveTo(x, y);
        } else {
            waveCtx.lineTo(x, y);
        }
    }
    waveCtx.stroke();

    // Amplitude left axis title (positioned comfortably left of labels)
    waveCtx.save();
    waveCtx.translate(15, padTop + plotHeight / 2);
    waveCtx.rotate(-Math.PI / 2);
    waveCtx.textAlign = 'center';
    waveCtx.fillStyle = '#cbd5e1';
    waveCtx.font = '10px var(--font-primary)';
    waveCtx.fillText('Amplitude', 0, 0); // Labeled 'Amplitude' exactly matching ui.py
    waveCtx.restore();

    // Samples bottom axis title
    waveCtx.textAlign = 'center';
    waveCtx.fillStyle = '#cbd5e1';
    waveCtx.font = '10px var(--font-primary)';
    waveCtx.fillText('Samples', padLeft + plotWidth / 2, h - 10); // Labeled 'Samples' matching ui.py
}

function drawSpectrum() {
    const w = specCanvas.width;
    const h = specCanvas.height;
    if (w === 0 || h === 0) return;

    specCtx.fillStyle = '#000000'; // PyQt graph black background
    specCtx.fillRect(0, 0, w, h);

    const padLeft = 65; // Increased padding to prevent label overlap
    const padRight = 10;
    const padTop = 12;
    const padBottom = 26;
    const plotWidth = w - padLeft - padRight;
    const plotHeight = h - padTop - padBottom;

    if (plotWidth <= 0 || plotHeight <= 0) return;

    // --- 1. Magnitude (dB) Y Axis ticks ---
    specCtx.font = '10px var(--font-mono)';
    specCtx.textAlign = 'right';
    specCtx.textBaseline = 'middle';
    
    // PyQt specturm limit range is -80 to 5 dB
    const dbTicks = [5, 0, -20, -40, -60, -80];
    dbTicks.forEach(tick => {
        const valNorm = (tick - (-80)) / (5 - (-80)); // Map -80..5 to 0..1
        const y = padTop + (1.0 - valNorm) * plotHeight;

        specCtx.strokeStyle = tick === -80 ? 'rgba(255, 255, 255, 0.3)' : 'rgba(255, 255, 255, 0.12)';
        specCtx.beginPath();
        specCtx.moveTo(padLeft, y);
        specCtx.lineTo(w - padRight, y);
        specCtx.stroke();

        specCtx.fillStyle = '#cbd5e1';
        specCtx.fillText(`${tick}dB`, padLeft - 6, y);
    });

    // --- 2. Frequency (Hz) X Axis ticks ---
    const fMin = specFreqMin;
    const fMax = specFreqMax;
    const fSpan = fMax - fMin;

    let freqInterval = 1000;
    if (fSpan < 300) freqInterval = 50;
    else if (fSpan < 800) freqInterval = 100;
    else if (fSpan < 2000) freqInterval = 250;
    else if (fSpan < 5000) freqInterval = 500;
    else if (fSpan < 10000) freqInterval = 1000;
    else freqInterval = 2000;

    // Dynamically adjust tick density based on screen width to guarantee NO overlap
    const maxSpecTicks = Math.max(2, Math.floor(plotWidth / 75));
    while ((fSpan / freqInterval) > maxSpecTicks) {
        if (freqInterval === 50) freqInterval = 100;
        else if (freqInterval === 100) freqInterval = 250;
        else if (freqInterval === 250) freqInterval = 500;
        else if (freqInterval === 500) freqInterval = 1000;
        else if (freqInterval === 1000) freqInterval = 2000;
        else if (freqInterval === 2000) freqInterval = 5000;
        else if (freqInterval === 5000) freqInterval = 10000;
        else {
            freqInterval += 5000;
        }
    }

    specCtx.textAlign = 'center';
    specCtx.textBaseline = 'top';
    specCtx.strokeStyle = 'rgba(255, 255, 255, 0.1)';

    const firstTick = Math.ceil(fMin / freqInterval) * freqInterval;
    for (let f = firstTick; f <= fMax; f += freqInterval) {
        const xNorm = (f - fMin) / fSpan;
        const x = padLeft + xNorm * plotWidth;

        specCtx.beginPath();
        specCtx.moveTo(x, padTop);
        specCtx.lineTo(x, padTop + plotHeight);
        specCtx.stroke();

        let label = `${f}Hz`;
        if (f >= 1000) {
            label = `${(f / 1000).toFixed(1)}kHz`;
        }
        specCtx.fillStyle = '#cbd5e1';
        specCtx.fillText(label, x, padTop + plotHeight + 4);
    }

    // --- 3. FFT Spectrum Curve ---
    const binCount = analyserNode ? analyserNode.frequencyBinCount : 4096;
    const hzPerBin = (SAMPLE_RATE / 2) / binCount;

    const points = [];
    if (isEngineReady && freqData) {
        for (let i = 0; i < binCount; i++) {
            const freq = i * hzPerBin;
            if (freq < fMin) continue;
            if (freq > fMax) break;

            const x = padLeft + ((freq - fMin) / fSpan) * plotWidth;
            
            // byte(0..255) => db(-100..0)
            const db = (freqData[i] / 255.0) * 100 - 100;
            const valNorm = Math.max(0, (db - (-80)) / (5 - (-80))); // Map -80..5 range and clamp to 0
            const y = padTop + (1.0 - valNorm) * plotHeight;

            points.push({ x, y });
        }
    }

    if (points.length > 0) {
        // Outline spectrum curve in PyQtGraph cyan (pen='c')
        specCtx.beginPath();
        specCtx.strokeStyle = '#00ffff'; // Pure PyQtGraph cyan
        specCtx.lineWidth = 1.6;
        points.forEach((p, idx) => {
            if (idx === 0) specCtx.moveTo(p.x, p.y);
            else specCtx.lineTo(p.x, p.y);
        });
        specCtx.stroke();
    }

    // Left axis title (comfortably left of labels)
    specCtx.save();
    specCtx.translate(15, padTop + plotHeight / 2);
    specCtx.rotate(-Math.PI / 2);
    specCtx.textAlign = 'center';
    specCtx.fillStyle = '#cbd5e1';
    specCtx.font = '10px var(--font-primary)';
    specCtx.fillText('Magnitude (dB)', 0, 0); // Labeled 'Magnitude (dB)' exactly matching ui.py
    specCtx.restore();

    // Bottom axis title
    specCtx.textAlign = 'center';
    specCtx.fillStyle = '#cbd5e1';
    specCtx.font = '10px var(--font-primary)';
    specCtx.fillText('Frequency (Hz)', padLeft + plotWidth / 2, h - 10); // Labeled 'Frequency (Hz)' matching ui.py
}

// --- 3rd Visualizer: Waterfall Spectrogram ---
function drawSpectrogram() {
    const w = specgCanvas.width;
    const h = specgCanvas.height;
    if (w === 0 || h === 0) return;

    // Shift waterfall contents 1 pixel left using GPU hardware drawing
    specgCtx.drawImage(specgCanvas, 1, 0, w - 1, h, 0, 0, w - 1, h);

    // Prepare a 1-pixel wide column to insert at the rightmost edge (x = w - 1)
    const colImg = specgCtx.createImageData(1, h);
    const pix = colImg.data;

    const minFreq = 20;
    const maxFreq = SAMPLE_RATE / 2;

    // Scale frequency bins to match the 512px height using a logarithmic scale
    for (let i = 0; i < h; i++) {
        let db = -100;
        if (isEngineReady && freqData && analyserNode) {
            const hzPerBin = maxFreq / analyserNode.frequencyBinCount;
            const freq = minFreq * Math.pow(maxFreq / minFreq, i / h);
            const binIndex = Math.floor(freq / hzPerBin);
            const safeBinIndex = Math.max(0, Math.min(analyserNode.frequencyBinCount - 1, binIndex));
            // byte data (0 to 255) maps roughly to -100dB to 0dB
            db = (freqData[safeBinIndex] / 255.0) * 100 - 100;
        }

        // Normalize between PyQt spectrogram bounds [-80dB, 5dB]
        let v = (db - (-80)) / (5 - (-80));
        v = Math.max(0.0, Math.min(1.0, v));

        // Apply PyQt color mapping: pos [0, 0.5, 1.0] -> [black, cyan, yellow]
        let r = 0, g = 0, b = 0;
        if (v < 0.5) {
            // Black (0,0,0) to Cyan (0,255,255)
            const t = v / 0.5;
            g = Math.floor(t * 255);
            b = Math.floor(t * 255);
        } else {
            // Cyan (0,255,255) to Yellow (255,255,0)
            const t = (v - 0.5) / 0.5;
            r = Math.floor(t * 255);
            g = 255;
            b = Math.floor((1.0 - t) * 255);
        }

        // Target pixel index in 1x512 col data
        // Flip vertically so low frequencies (i=0) are at the bottom!
        const y = h - 1 - i;
        const pixelIdx = y * 4;
        pix[pixelIdx]     = r;   // Red
        pix[pixelIdx + 1] = g;   // Green
        pix[pixelIdx + 2] = b;   // Blue
        pix[pixelIdx + 3] = 255; // Alpha
    }

    // Insert new 1px column at the right edge
    specgCtx.putImageData(colImg, w - 1, 0);
    
    drawSpectrogramAxis();
}

function drawSpectrogramAxis() {
    if (!specgAxisCanvas || !specgAxisCtx) return;

    const aw = specgAxisCanvas.width;
    const ah = specgAxisCanvas.height;
    if (aw === 0 || ah === 0) return;

    specgAxisCtx.clearRect(0, 0, aw, ah);

    const padLeft = 65; // Match padding of other plots

    // Draw dark semi-transparent overlay behind the axis so text is legible
    specgAxisCtx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    specgAxisCtx.fillRect(0, 0, padLeft, ah);

    specgAxisCtx.fillStyle = '#cbd5e1';
    specgAxisCtx.font = '10px var(--font-mono)';
    specgAxisCtx.textAlign = 'right';
    specgAxisCtx.textBaseline = 'middle';

    const minFreq = 20;
    const maxFreq = SAMPLE_RATE / 2;
    const freqs = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 20000];
    
    freqs.forEach(f => {
        // Logarithmic ratio
        const ratio = Math.log(f / minFreq) / Math.log(maxFreq / minFreq);
        // Map to pixel coordinate (inverted so high is top)
        const y = ah - 1 - (ratio * ah);
        
        let label = `${f}Hz`;
        if (f >= 1000) label = `${f/1000}kHz`;
        
        // Draw tick line across
        specgAxisCtx.beginPath();
        specgAxisCtx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        specgAxisCtx.moveTo(padLeft, y);
        specgAxisCtx.lineTo(aw, y);
        specgAxisCtx.stroke();
        
        // Draw text
        specgAxisCtx.fillStyle = '#cbd5e1';
        specgAxisCtx.fillText(label, padLeft - 6, y);
    });

    // Left axis title
    specgAxisCtx.save();
    specgAxisCtx.translate(15, ah / 2);
    specgAxisCtx.rotate(-Math.PI / 2);
    specgAxisCtx.textAlign = 'center';
    specgAxisCtx.fillStyle = '#cbd5e1';
    specgAxisCtx.font = '10px var(--font-primary)';
    specgAxisCtx.fillText('Frequency', 0, 0);
    specgAxisCtx.restore();
}
