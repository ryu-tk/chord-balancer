class SynthCore {
    constructor(sampleRate = 44100) {
        this.sampleRate = sampleRate;
        this.baseFreq = 0.0; // 0 means silence
        this.isMinor = false;
        this.add7th = false;
        this.isEqualTemperament = false;
        this.masterVolume = 0.5 * 0.15;

        // 4 Voices: Root, Third, Fifth, Seventh
        this.voices = [
            { vol: 0.8, wave: 'sine', active: true },   // Root
            { vol: 0.6, wave: 'sine', active: true },   // Third
            { vol: 0.6, wave: 'sine', active: true },   // Fifth
            { vol: 0.5, wave: 'sine', active: false },  // Seventh
        ];

        this.note_t = 0.0;
    }

    setRootFreq(freq) {
        if (freq > 0 && freq !== this.baseFreq) {
            this.note_t = 0.0;
        }
        this.baseFreq = freq;
    }

    setMinor(isMinor) {
        this.isMinor = isMinor;
    }

    set7th(add7th) {
        this.add7th = add7th;
        this.voices[3].active = add7th;
    }

    setEqualTemperament(isEqual) {
        this.isEqualTemperament = isEqual;
    }

    setVoiceParams(voiceIdx, vol, wave) {
        this.voices[voiceIdx].vol = vol;
        this.voices[voiceIdx].wave = wave;
    }

    setMasterVolume(vol) {
        this.masterVolume = vol * 0.15;
    }

    getWaveforms() {
        return ['sine', 'triangle', 'sawtooth', 'square', 'pulse', 'soft_clip', 'half_sine', 'piano', 'vocal_a', 'vocal_o', 'vocal_u', 'opera_a', 'opera_o', 'opera_u'];
    }

    _getRatios() {
        let r_root, r_third, r_fifth, r_seventh;
        if (this.isEqualTemperament) {
            r_root = 1.0;
            r_third = this.isMinor ? Math.pow(2.0, 3.0 / 12.0) : Math.pow(2.0, 4.0 / 12.0);
            r_fifth = Math.pow(2.0, 7.0 / 12.0);
            r_seventh = this.isMinor ? Math.pow(2.0, 10.0 / 12.0) : Math.pow(2.0, 11.0 / 12.0);
        } else {
            r_root = 1.0;
            r_third = this.isMinor ? 6.0 / 5.0 : 5.0 / 4.0;
            r_fifth = 3.0 / 2.0;
            r_seventh = this.isMinor ? 7.0 / 4.0 : 15.0 / 8.0;
        }
        return [r_root, r_third, r_fifth, r_seventh];
    }

    getStaticWaveform(frames = 2000) {
        const out = new Float32Array(frames);
        if (this.baseFreq > 0) {
            const ratios = this._getRatios();
            for (let i = 0; i < 4; i++) {
                const v = this.voices[i];
                if (v.active && v.vol > 0) {
                    const freq = this.baseFreq * ratios[i];
                    const wave = this._generateWave(0.0, frames, freq, v.wave);
                    for (let j = 0; j < frames; j++) {
                        out[j] += wave[j] * v.vol;
                    }
                }
            }
            for (let j = 0; j < frames; j++) {
                out[j] *= this.masterVolume;
                // Clip
                if (out[j] > 1.0) out[j] = 1.0;
                else if (out[j] < -1.0) out[j] = -1.0;
            }
        }
        return Array.from(out); // Return standard array matching Pyodide toJs() behavior or Float32Array if app.js handles it
    }

    _generateWave(start_t, frames, freq, waveType) {
        const out = new Float32Array(frames);
        if (freq <= 0) return out;

        const twoPiFreq = 2 * Math.PI * freq;
        const dt = 1.0 / this.sampleRate;

        if (waveType === 'sine') {
            for (let i = 0; i < frames; i++) {
                out[i] = Math.sin(twoPiFreq * (start_t + i * dt));
            }
        } else if (waveType === 'triangle') {
            const K = Math.min(100, Math.floor(22000 / freq));
            if (K > 0) {
                for (let k = 1; k <= K; k += 2) {
                    const weight = (k % 4 === 1 ? 1 : -1) / (k * k);
                    const kTwoPiFreq = k * twoPiFreq;
                    for (let i = 0; i < frames; i++) {
                        out[i] += weight * Math.sin(kTwoPiFreq * (start_t + i * dt));
                    }
                }
                let max_val = 0;
                for (let i = 0; i < frames; i++) max_val = Math.max(max_val, Math.abs(out[i]));
                if (max_val > 0) {
                    for (let i = 0; i < frames; i++) out[i] /= max_val;
                }
            }
        } else if (waveType === 'sawtooth') {
            const K = Math.min(100, Math.floor(22000 / freq));
            if (K > 0) {
                for (let k = 1; k <= K; k++) {
                    const weight = (k % 2 === 0 ? -1 : 1) / k;
                    const kTwoPiFreq = k * twoPiFreq;
                    for (let i = 0; i < frames; i++) {
                        out[i] += weight * Math.sin(kTwoPiFreq * (start_t + i * dt));
                    }
                }
                let max_val = 0;
                for (let i = 0; i < frames; i++) max_val = Math.max(max_val, Math.abs(out[i]));
                if (max_val > 0) {
                    for (let i = 0; i < frames; i++) out[i] /= max_val;
                }
            }
        } else if (waveType === 'square') {
            const K = Math.min(100, Math.floor(22000 / freq));
            if (K > 0) {
                for (let k = 1; k <= K; k += 2) {
                    const weight = 1.0 / k;
                    const kTwoPiFreq = k * twoPiFreq;
                    for (let i = 0; i < frames; i++) {
                        out[i] += weight * Math.sin(kTwoPiFreq * (start_t + i * dt));
                    }
                }
                let max_val = 0;
                for (let i = 0; i < frames; i++) max_val = Math.max(max_val, Math.abs(out[i]));
                if (max_val > 0) {
                    for (let i = 0; i < frames; i++) out[i] /= max_val;
                }
            }
        } else if (waveType === 'pulse') {
            const K = Math.min(100, Math.floor(22000 / freq));
            if (K > 0) {
                const d = 0.25;
                for (let k = 1; k <= K; k++) {
                    const weight = Math.sin(k * Math.PI * d) / k;
                    const kTwoPiFreq = k * twoPiFreq;
                    for (let i = 0; i < frames; i++) {
                        out[i] += weight * Math.sin(kTwoPiFreq * (start_t + i * dt));
                    }
                }
                let max_val = 0;
                for (let i = 0; i < frames; i++) max_val = Math.max(max_val, Math.abs(out[i]));
                if (max_val > 0) {
                    for (let i = 0; i < frames; i++) out[i] /= max_val;
                }
            }
        } else if (waveType === 'soft_clip') {
            for (let i = 0; i < frames; i++) {
                out[i] = Math.tanh(2.0 * Math.sin(twoPiFreq * (start_t + i * dt)));
            }
        } else if (waveType === 'half_sine') {
            for (let i = 0; i < frames; i++) {
                out[i] = Math.max(0, Math.sin(twoPiFreq * (start_t + i * dt)));
            }
        } else if (waveType === 'piano') {
            const harmonics = [1, 2, 3, 4, 5];
            const weights = [0.6, 0.25, 0.15, 0.1, 0.05];
            for (let h = 0; h < harmonics.length; h++) {
                const k = harmonics[h];
                if (k * freq < 22000) {
                    const weight = weights[h];
                    const kTwoPiFreq = k * twoPiFreq;
                    for (let i = 0; i < frames; i++) {
                        out[i] += weight * Math.sin(kTwoPiFreq * (start_t + i * dt));
                    }
                }
            }
        } else if (['vocal', 'vocal_a', 'vocal_o', 'vocal_u', 'opera_a', 'opera_o', 'opera_u'].includes(waveType)) {
            const max_harmonic = Math.min(40, Math.floor(22000 / freq));
            if (max_harmonic > 0) {
                let f1 = 750.0, bw1 = 100.0, a1 = 0.8;
                let f2 = 1250.0, bw2 = 120.0, a2 = 0.4;
                let f3 = 2800.0, bw3 = 150.0, a3 = 0.15;
                let fs = 3800.0, bws = 200.0, as_amp = 0.45;
                let has_singer_formant = true;

                if (waveType === 'vocal_a') {
                    f1 = 510.0; bw1 = 90.0; a1 = 0.8;
                    f2 = 1030.0; bw2 = 100.0; a2 = 0.4;
                    f3 = 2500.0; bw3 = 200.0; a3 = 0.01;
                    has_singer_formant = false;
                } else if (waveType === 'vocal_o') {
                    f1 = 510.0; bw1 = 95.0; a1 = 0.9;
                    f2 = 950.0; bw2 = 110.0; a2 = 0.04;
                    f3 = 2500.0; bw3 = 200.0; a3 = 0.01;
                    has_singer_formant = false;
                } else if (waveType === 'vocal_u') {
                    f1 = 320.0; bw1 = 80.0; a1 = 1.0;
                    f2 = 1300.0; bw2 = 100.0; a2 = 0.16;
                    f3 = 2400.0; bw3 = 200.0; a3 = 0.01;
                    has_singer_formant = false;
                } else if (waveType === 'opera_o') {
                    f1 = 550.0; bw1 = 90.0; a1 = 0.8;
                    f2 = 850.0; bw2 = 100.0; a2 = 0.3;
                    f3 = 2400.0; bw3 = 120.0; a3 = 0.15;
                    fs = 3200.0; bws = 150.0; as_amp = 0.4;
                    has_singer_formant = true;
                } else if (waveType === 'opera_u') {
                    f1 = 350.0; bw1 = 80.0; a1 = 0.9;
                    f2 = 750.0; bw2 = 100.0; a2 = 0.25;
                    f3 = 2400.0; bw3 = 120.0; a3 = 0.1;
                    fs = 3000.0; bws = 150.0; as_amp = 0.35;
                    has_singer_formant = true;
                }

                for (let k = 1; k <= max_harmonic; k++) {
                    const h_freq = k * freq;
                    
                    let g_total = 0;
                    g_total += a1 * Math.exp(-Math.pow(h_freq - f1, 2) / (2 * Math.pow(bw1, 2)));
                    g_total += a2 * Math.exp(-Math.pow(h_freq - f2, 2) / (2 * Math.pow(bw2, 2)));
                    g_total += a3 * Math.exp(-Math.pow(h_freq - f3, 2) / (2 * Math.pow(bw3, 2)));

                    if (has_singer_formant) {
                        g_total += as_amp * Math.exp(-Math.pow(h_freq - fs, 2) / (2 * Math.pow(bws, 2)));
                    }

                    g_total += 0.05 / k; // Source leak

                    if (k === 1) {
                        g_total += 1.5; // Boost fundamental
                    }

                    const kTwoPiFreq = k * twoPiFreq;
                    for (let i = 0; i < frames; i++) {
                        out[i] += g_total * Math.sin(kTwoPiFreq * (start_t + i * dt));
                    }
                }

                let max_val = 0;
                for (let i = 0; i < frames; i++) max_val = Math.max(max_val, Math.abs(out[i]));
                if (max_val > 0) {
                    for (let i = 0; i < frames; i++) {
                        out[i] = 0.8 * out[i] / max_val;
                    }
                }
            }
        } else {
            // Default fallback
            for (let i = 0; i < frames; i++) {
                out[i] = Math.sin(twoPiFreq * (start_t + i * dt));
            }
        }

        return out;
    }

    generateBlock(frames) {
        const out = new Float32Array(frames);
        
        if (this.baseFreq > 0) {
            const ratios = this._getRatios();
            for (let i = 0; i < 4; i++) {
                const v = this.voices[i];
                if (v.active && v.vol > 0) {
                    const freq = this.baseFreq * ratios[i];
                    const wave = this._generateWave(this.note_t, frames, freq, v.wave);
                    for (let j = 0; j < frames; j++) {
                        out[j] += wave[j] * v.vol;
                    }
                }
            }
        }

        // Apply master volume and clip
        for (let j = 0; j < frames; j++) {
            out[j] *= this.masterVolume;
            if (out[j] > 1.0) out[j] = 1.0;
            else if (out[j] < -1.0) out[j] = -1.0;
        }

        // Advance time
        this.note_t += frames / this.sampleRate;

        return Array.from(out); // Return standard array matching Pyodide toJs() behavior or Float32Array if app.js handles it
    }
}

// Ensure it's available globally in the browser
window.SynthCore = SynthCore;
