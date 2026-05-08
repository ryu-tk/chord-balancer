import numpy as np
import sounddevice as sd # type: ignore
from scipy import signal # type: ignore
import threading
from typing import List, Dict, Union, Any, TypedDict

class VoiceConfig(TypedDict):
    vol: float
    wave: str
    active: bool

class AudioEngine:
    def __init__(self, sample_rate: int = 44100) -> None:
        self.sample_rate: int = sample_rate
        self.base_freq: float = 0.0 # 0 means silence
        self.is_minor: bool = False
        self.add_7th: bool = False
        self.is_equal_temperament: bool = False
        self.master_volume: float = 0.5
        
        # 4 Voices: Root, Third, Fifth, Seventh
        self.voices: List[VoiceConfig] = [
            {'vol': 0.8, 'wave': 'sine', 'active': True},   # Root
            {'vol': 0.6, 'wave': 'sine', 'active': True},   # Third
            {'vol': 0.6, 'wave': 'sine', 'active': True},   # Fifth
            {'vol': 0.5, 'wave': 'sine', 'active': False},  # Seventh
        ]
        
        self.note_t: float = 0.0
        
        # Small ring buffer for plotting
        self.buffer_size: int = 4096
        self.audio_buffer: np.ndarray = np.zeros(self.buffer_size)
        self.buffer_lock: threading.Lock = threading.Lock()
        
        self.stream = sd.OutputStream(
            samplerate=self.sample_rate,
            channels=1,
            callback=self._audio_callback,
            blocksize=1024
        )
        self.stream.start()

    def stop(self) -> None:
        self.stream.stop()
        self.stream.close()

    def set_root_freq(self, freq: float) -> None:
        if freq > 0 and freq != self.base_freq:
            self.note_t = 0.0
        self.base_freq = freq

    def set_minor(self, is_minor: bool) -> None:
        self.is_minor = is_minor

    def set_7th(self, add_7th: bool) -> None:
        self.add_7th = add_7th
        self.voices[3]['active'] = add_7th

    def set_equal_temperament(self, is_equal: bool) -> None:
        self.is_equal_temperament = is_equal

    def set_voice_params(self, voice_idx: int, vol: float, wave: str) -> None:
        self.voices[voice_idx]['vol'] = vol
        self.voices[voice_idx]['wave'] = wave

    def set_master_volume(self, vol: float) -> None:
        self.master_volume = vol

    def get_waveforms(self) -> List[str]:
        return ['sine', 'triangle', 'sawtooth', 'square', 'pulse', 'soft_clip', 'half_sine', 'piano', 'vocal_a', 'vocal_o', 'vocal_u', 'opera_a', 'opera_o', 'opera_u']

    def _get_ratios(self) -> List[float]:
        if self.is_equal_temperament:
            r_root = 1.0
            r_third = 2.0 ** (3.0 / 12.0) if self.is_minor else 2.0 ** (4.0 / 12.0)
            r_fifth = 2.0 ** (7.0 / 12.0)
            r_seventh = 2.0 ** (10.0 / 12.0) if self.is_minor else 2.0 ** (11.0 / 12.0)
        else:
            r_root = 1.0
            r_third = 6.0/5.0 if self.is_minor else 5.0/4.0
            r_fifth = 3.0/2.0
            r_seventh = 7.0/4.0 if self.is_minor else 15.0/8.0
        return [r_root, r_third, r_fifth, r_seventh]

    def get_static_waveform(self, frames: int = 2000) -> np.ndarray:
        t_array: np.ndarray = np.arange(frames) / self.sample_rate
        out: np.ndarray = np.zeros(frames)
        if self.base_freq > 0:
            ratios = self._get_ratios()
            for i in range(4):
                v: VoiceConfig = self.voices[i]
                if v['active'] and v['vol'] > 0:
                    freq: float = self.base_freq * ratios[i]
                    wave: np.ndarray = self._generate_wave(t_array, freq, v['wave'])
                    out += wave * v['vol']
            out *= self.master_volume
            out = np.clip(out, -1.0, 1.0)
        return out

    def _generate_wave(self, t_array: np.ndarray, freq: float, wave_type: str) -> np.ndarray:
        # Avoid division by zero if frequency is zero
        if freq <= 0:
            return np.zeros_like(t_array)
            
        phase: np.ndarray = 2 * np.pi * freq * t_array
        if wave_type == 'sine':
            return np.sin(phase)
            
        elif wave_type == 'triangle':
            # Band-limited Triangle wave via vectorized additive synthesis
            K = min(100, int(22000 / freq)) if freq > 0 else 0
            if K > 0:
                k = np.arange(1, K + 1)
                k = k[k % 2 == 1]
                weights = ((-1.0) ** ((k - 1) // 2)) / (k ** 2)
                phases = 2 * np.pi * freq * k[:, np.newaxis] * t_array[np.newaxis, :]
                out = np.sum(weights[:, np.newaxis] * np.sin(phases), axis=0)
                max_val = np.max(np.abs(out))
                if max_val > 0:
                    out = out / max_val
                return out
            return np.zeros_like(t_array)
            
        elif wave_type == 'sawtooth':
            # Band-limited Sawtooth wave via vectorized additive synthesis
            K = min(100, int(22000 / freq)) if freq > 0 else 0
            if K > 0:
                k = np.arange(1, K + 1)
                weights = ((-1.0) ** (k + 1)) / k
                phases = 2 * np.pi * freq * k[:, np.newaxis] * t_array[np.newaxis, :]
                out = np.sum(weights[:, np.newaxis] * np.sin(phases), axis=0)
                max_val = np.max(np.abs(out))
                if max_val > 0:
                    out = out / max_val
                return out
            return np.zeros_like(t_array)
            
        elif wave_type == 'square':
            # Band-limited Square wave via vectorized additive synthesis
            K = min(100, int(22000 / freq)) if freq > 0 else 0
            if K > 0:
                k = np.arange(1, K + 1)
                k = k[k % 2 == 1]
                weights = 1.0 / k
                phases = 2 * np.pi * freq * k[:, np.newaxis] * t_array[np.newaxis, :]
                out = np.sum(weights[:, np.newaxis] * np.sin(phases), axis=0)
                max_val = np.max(np.abs(out))
                if max_val > 0:
                    out = out / max_val
                return out
            return np.zeros_like(t_array)
            
        elif wave_type == 'pulse':
            # Band-limited Pulse wave (25% duty cycle) via vectorized additive synthesis
            K = min(100, int(22000 / freq)) if freq > 0 else 0
            if K > 0:
                k = np.arange(1, K + 1)
                d = 0.25
                weights = np.sin(k * np.pi * d) / k
                phases = 2 * np.pi * freq * k[:, np.newaxis] * t_array[np.newaxis, :]
                out = np.sum(weights[:, np.newaxis] * np.sin(phases), axis=0)
                max_val = np.max(np.abs(out))
                if max_val > 0:
                    out = out / max_val
                return out
            return np.zeros_like(t_array)
            
        elif wave_type == 'soft_clip':
            return np.tanh(2.0 * np.sin(phase))
        elif wave_type == 'half_sine':
            return np.clip(np.sin(phase), 0, None)
            
        elif wave_type == 'piano':
            # Band-limited Piano-like additive synthesis (vectorized)
            out = np.zeros_like(t_array)
            harmonics = np.array([1, 2, 3, 4, 5])
            weights = np.array([0.6, 0.25, 0.15, 0.1, 0.05])
            # Filter out harmonics above Nyquist
            active = harmonics * freq < 22000
            if np.any(active) and freq > 0:
                harmonics = harmonics[active]
                weights = weights[active]
                phases = 2 * np.pi * freq * harmonics[:, np.newaxis] * t_array[np.newaxis, :]
                out = np.sum(weights[:, np.newaxis] * np.sin(phases), axis=0)
            return out
            
        elif wave_type in ('vocal', 'vocal_a', 'vocal_o', 'vocal_u', 'opera_a', 'opera_o', 'opera_u'):
            # Band-limited Formant synthesis using vectorized additive harmonics
            out = np.zeros_like(t_array)
            max_harmonic = min(40, int(22000 / freq)) if freq > 0 else 0
            if max_harmonic > 0:
                v_harmonics = np.arange(1, max_harmonic + 1)
                h_freqs = v_harmonics * freq
                
                # Default (Opera 'Aah' / opera_a)
                f1, bw1, a1 = 750.0, 100.0, 0.8
                f2, bw2, a2 = 1250.0, 120.0, 0.4
                f3, bw3, a3 = 2800.0, 150.0, 0.15
                fs, bws, as_amp = 3800.0, 200.0, 0.45
                has_singer_formant = True
                
                # Apply vowel-specific formant profiles fitted to user's choral measurements
                if wave_type == 'vocal_a':
                    # User's Choral 'Aah' (F1 around 510Hz to boost 2nd, F2 at 1030Hz to boost 4th)
                    f1, bw1, a1 = 510.0, 90.0, 0.8
                    f2, bw2, a2 = 1030.0, 100.0, 0.4
                    f3, bw3, a3 = 2500.0, 200.0, 0.01
                    has_singer_formant = False
                elif wave_type == 'vocal_o':
                    # User's Choral 'Oh' (F1 lowered to 510Hz to boost 2nd harmonic, F2 at 950Hz)
                    f1, bw1, a1 = 510.0, 95.0, 0.9
                    f2, bw2, a2 = 950.0, 110.0, 0.04
                    f3, bw3, a3 = 2500.0, 200.0, 0.01
                    has_singer_formant = False
                elif wave_type == 'vocal_u':
                    # User's Choral 'Uoh' (F1 very low at 320Hz to boost fundamental, F2 at 1300Hz to boost 5th harmonic)
                    f1, bw1, a1 = 320.0, 80.0, 1.0
                    f2, bw2, a2 = 1300.0, 100.0, 0.16
                    f3, bw3, a3 = 2400.0, 200.0, 0.01
                    has_singer_formant = False
                elif wave_type == 'opera_o':
                    # Opera 'Oh' (Rich F1/F2, with a high operatic ring at 3200Hz)
                    f1, bw1, a1 = 550.0, 90.0, 0.8
                    f2, bw2, a2 = 850.0, 100.0, 0.3
                    f3, bw3, a3 = 2400.0, 120.0, 0.15
                    fs, bws, as_amp = 3200.0, 150.0, 0.4
                    has_singer_formant = True
                elif wave_type == 'opera_u':
                    # Opera 'Uoh' (Low F1/F2, with a distinct ring at 3000Hz)
                    f1, bw1, a1 = 350.0, 80.0, 0.9
                    f2, bw2, a2 = 750.0, 100.0, 0.25
                    f3, bw3, a3 = 2400.0, 120.0, 0.1
                    fs, bws, as_amp = 3000.0, 150.0, 0.35
                    has_singer_formant = True
                
                # Compute formant gains
                g1 = a1 * np.exp(-((h_freqs - f1) ** 2) / (2 * (bw1 ** 2)))
                g2 = a2 * np.exp(-((h_freqs - f2) ** 2) / (2 * (bw2 ** 2)))
                g3 = a3 * np.exp(-((h_freqs - f3) ** 2) / (2 * (bw3 ** 2)))
                
                g_total = g1 + g2 + g3
                
                if has_singer_formant:
                    gs = as_amp * np.exp(-((h_freqs - fs) ** 2) / (2 * (bws ** 2)))
                    g_total += gs
                
                # Source wave leakage
                source_leak = 0.05 / v_harmonics
                g_total += source_leak
                
                # Explicitly boost the fundamental frequency (基音)
                g_total[0] += 1.5
                
                # Vectorized sum of harmonics
                phases = 2 * np.pi * h_freqs[:, np.newaxis] * t_array[np.newaxis, :]
                out = np.sum(g_total[:, np.newaxis] * np.sin(phases), axis=0)
                
                # Normalize to prevent distortion
                max_val = np.max(np.abs(out))
                if max_val > 0:
                    out = 0.8 * out / max_val
            return out
        else:
            return np.sin(phase)

    def _audio_callback(self, outdata: np.ndarray, frames: int, time: Any, status: sd.CallbackFlags) -> None:
        t_array: np.ndarray = self.note_t + np.arange(frames) / self.sample_rate
        self.note_t += frames / self.sample_rate
        
        out: np.ndarray = np.zeros(frames)
        
        if self.base_freq > 0:
            ratios = self._get_ratios()
            for i in range(4):
                v: VoiceConfig = self.voices[i]
                if v['active'] and v['vol'] > 0:
                    freq: float = self.base_freq * ratios[i]
                    wave: np.ndarray = self._generate_wave(t_array, freq, v['wave'])
                    out += wave * v['vol']
                    
        # Apply master volume
        out *= self.master_volume
        
        # Hard clipping to prevent wrap-around digital clipping (preserves 100% linear purity under 1.0)
        out = np.clip(out, -1.0, 1.0)
        
        outdata[:, 0] = out
        
        # update buffer
        with self.buffer_lock:
            self.audio_buffer = np.roll(self.audio_buffer, -frames)
            self.audio_buffer[-frames:] = out
            
    def get_buffer(self) -> np.ndarray:
        with self.buffer_lock:
            return self.audio_buffer.copy()
