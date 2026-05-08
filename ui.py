import sys
from typing import List, Optional
import numpy as np
from PyQt6.QtWidgets import (QApplication, QMainWindow, QWidget, QVBoxLayout, QHBoxLayout, 
                             QPushButton, QSlider, QLabel, QComboBox, QCheckBox, QGroupBox)
from PyQt6.QtCore import Qt, QTimer
import pyqtgraph as pg # type: ignore
from scipy.fft import rfft, rfftfreq # type: ignore
from synth import AudioEngine

# Piano key frequencies (A4 = 440Hz)
NOTE_NAMES: List[str] = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
def get_freq(n: int) -> float:
    # n=0 is C4 (middle C, ~261.63Hz)
    return 440.0 * (2.0 ** ((n - 9) / 12.0))

class PianoKey(QPushButton):
    def __init__(self, note_idx: int, parent: Optional[QWidget] = None) -> None:
        super().__init__(parent)
        self.note_idx: int = note_idx
        self.freq: float = get_freq(note_idx)
        name: str = NOTE_NAMES[note_idx % 12]
        octave: int = 4 + note_idx // 12
        self.setText(f"{name}{octave}")
        
        # simple styling for black/white keys
        if '#' in name:
            self.setStyleSheet("background-color: black; color: white; height: 100px; width: 22px; border: 1px solid gray;")
        else:
            self.setStyleSheet("background-color: white; color: black; height: 140px; width: 30px; border: 1px solid gray;")

class SynthUI(QMainWindow):
    def __init__(self, engine: AudioEngine) -> None:
        super().__init__()
        self.engine: AudioEngine = engine
        self.setWindowTitle("Chord Synthesizer")
        self.resize(1200, 800)
        
        main_widget = QWidget()
        self.setCentralWidget(main_widget)
        main_layout = QHBoxLayout(main_widget)
        
        left_panel = QWidget()
        left_layout = QVBoxLayout(left_panel)
        main_layout.addWidget(left_panel, stretch=2)
        
        right_panel = QWidget()
        plots_layout = QVBoxLayout(right_panel)
        main_layout.addWidget(right_panel, stretch=3)
        
        # --- Top Section: Controls ---
        from PyQt6.QtWidgets import QGridLayout
        controls_layout = QGridLayout()
        left_layout.addLayout(controls_layout)
        
        # Voices
        self.voice_groups: List[QGroupBox] = []
        voice_names: List[str] = ["Root", "Third", "Fifth", "Seventh"]
        for i in range(4):
            gb = QGroupBox(voice_names[i])
            vbox = QVBoxLayout()
            
            # Volume slider
            vol_slider = QSlider(Qt.Orientation.Vertical)
            vol_slider.setRange(0, 100)
            initial_val = int(self.engine.voices[i]['vol'] * 100)
            vol_slider.setValue(initial_val)
            
            vol_label = QLabel(f"Vol: {initial_val}%")
            vol_slider.valueChanged.connect(lambda val, idx=i, lbl=vol_label: self._on_voice_vol_change(idx, val, lbl)) # type: ignore
            
            vbox.addWidget(vol_label, alignment=Qt.AlignmentFlag.AlignHCenter)
            vbox.addWidget(vol_slider, alignment=Qt.AlignmentFlag.AlignHCenter)
            
            # Waveform combo
            combo = QComboBox()
            combo.addItems(self.engine.get_waveforms())
            combo.setCurrentText(self.engine.voices[i]['wave'])
            combo.currentTextChanged.connect(lambda text, idx=i: self._on_voice_wave_change(idx, text)) # type: ignore
            vbox.addWidget(combo)
            
            gb.setLayout(vbox)
            controls_layout.addWidget(gb, i // 2, i % 2)
            self.voice_groups.append(gb)
            
        # Global Controls
        global_gb = QGroupBox("Global")
        global_vbox = QVBoxLayout()
        
        self.master_vol = QSlider(Qt.Orientation.Horizontal)
        self.master_vol.setRange(0, 100)
        initial_master = int(self.engine.master_volume * 100)
        self.master_vol.setValue(initial_master)
        
        self.master_vol_label = QLabel(f"Master Volume: {initial_master}%")
        self.master_vol.valueChanged.connect(self._on_master_vol_change) # type: ignore
        global_vbox.addWidget(self.master_vol_label)
        global_vbox.addWidget(self.master_vol)
        
        self.chk_minor = QCheckBox("Minor Chord")
        self.chk_minor.toggled.connect(self.engine.set_minor) # type: ignore
        global_vbox.addWidget(self.chk_minor)
        
        self.chk_7th = QCheckBox("Add 7th")
        self.chk_7th.toggled.connect(self._on_7th_toggled) # type: ignore
        global_vbox.addWidget(self.chk_7th)
        
        self.chk_hold = QCheckBox("Hold Note")
        self.chk_hold.toggled.connect(self._on_hold_toggled) # type: ignore
        global_vbox.addWidget(self.chk_hold)
        
        self.chk_equal = QCheckBox("Equal Temperament (平均律)")
        self.chk_equal.toggled.connect(self.engine.set_equal_temperament) # type: ignore
        global_vbox.addWidget(self.chk_equal)
        
        global_gb.setLayout(global_vbox)
        controls_layout.addWidget(global_gb, 2, 0, 1, 2)
        
        # --- Middle Section: Keyboard ---
        kb_layout = QHBoxLayout()
        kb_layout.setSpacing(0)
        kb_layout.setAlignment(Qt.AlignmentFlag.AlignHCenter)
        left_layout.addLayout(kb_layout)
        left_layout.addStretch(1)
        self.keys: List[PianoKey] = []
        # C4 to C5
        for i in range(13):
            btn = PianoKey(i)
            btn.pressed.connect(lambda f=btn.freq: self.engine.set_root_freq(f)) # type: ignore
            btn.released.connect(self._on_key_released) # type: ignore
            kb_layout.addWidget(btn, alignment=Qt.AlignmentFlag.AlignTop)
            self.keys.append(btn)
            
        # --- Right Section: Plots ---
        # (plots_layout is already created and added to the right panel)
        
        # Waveform Plot
        self.plot_wave = pg.PlotWidget(title="Waveform")
        self.plot_wave.setYRange(-1.5, 1.5)
        self.plot_wave.setLabel('left', 'Amplitude')
        self.plot_wave.setLabel('bottom', 'Samples')
        plots_layout.addWidget(self.plot_wave)
        self.curve_wave = self.plot_wave.plot(pen='y')
        
        # Spectrum Plot
        self.plot_spec = pg.PlotWidget(title="Spectrum (FFT)")
        self.plot_spec.setYRange(-80, 5)
        self.plot_spec.setLabel('left', 'Magnitude (dB)')
        self.plot_spec.setLabel('bottom', 'Frequency (Hz)')
        plots_layout.addWidget(self.plot_spec)
        self.curve_spec = self.plot_spec.plot(pen='c')
        
        # Spectrogram
        self.plot_spectrogram = pg.PlotWidget(title="Spectrogram")
        self.plot_spectrogram.setLabel('left', 'Frequency (Hz)')
        self.plot_spectrogram.setLabel('bottom', 'Time')
        self.img_spectrogram = pg.ImageItem()
        self.plot_spectrogram.addItem(self.img_spectrogram)
        plots_layout.addWidget(self.plot_spectrogram)
        
        # Colormap for spectrogram
        pos: np.ndarray = np.array([0.0, 0.5, 1.0])
        color: np.ndarray = np.array([[0,0,0,255], [0,255,255,255], [255,255,0,255]], dtype=np.ubyte)
        cmap = pg.ColorMap(pos, color)
        self.img_spectrogram.setLookupTable(cmap.getLookupTable())
        
        self.spectrogram_data: np.ndarray = np.zeros((100, 512)) # Time x Freq
        self._spec_zoomed: bool = False
        
        # Timer for updating plots
        self.timer = QTimer()
        self.timer.timeout.connect(self.update_plots) # type: ignore
        self.timer.start(50) # 20 FPS

    def _on_voice_vol_change(self, idx: int, val: int, label: Optional[QLabel] = None) -> None:
        self.engine.voices[idx]['vol'] = val / 100.0
        if label:
            label.setText(f"Vol: {val}%")

    def _on_master_vol_change(self, val: int) -> None:
        self.engine.set_master_volume(val / 100.0)
        self.master_vol_label.setText(f"Master Volume: {val}%")

    def _on_voice_wave_change(self, idx: int, text: str) -> None:
        self.engine.voices[idx]['wave'] = text
        
    def _on_7th_toggled(self, checked: bool) -> None:
        self.engine.set_7th(checked)

    def _on_key_released(self) -> None:
        if not self.chk_hold.isChecked():
            if not any(k.isDown() for k in self.keys):
                self.engine.set_root_freq(0)

    def _on_hold_toggled(self, checked: bool) -> None:
        if not checked:
            if not any(k.isDown() for k in self.keys):
                self.engine.set_root_freq(0)

    def update_plots(self) -> None:
        buf: np.ndarray = self.engine.get_buffer()
        
        # Waveform - Static calculation for perfect stabilization
        static_buf: np.ndarray = self.engine.get_static_waveform(2000)
        self.curve_wave.setData(static_buf)
        
        # FFT - Apply Blackman window to prevent spectral leakage (making peaks very sharp in dB scale)
        window = np.blackman(len(buf))
        yf: np.ndarray = rfft(buf * window)
        xf: np.ndarray = rfftfreq(len(buf), 1 / self.engine.sample_rate)
        # Normalize by coherent gain (sum of window elements) to preserve correct dB levels
        norm_mag = np.abs(yf) / np.sum(window)
        # Convert to dB (range limited to [-80, 0] dB to prevent log10(0))
        db_mag = 20 * np.log10(np.clip(norm_mag, 1e-4, None))
        self.curve_spec.setData(xf, db_mag)
        
        # Auto-range X for spectrum based on first run
        if not self._spec_zoomed:
            self.plot_spec.setXRange(0, 2000)
            self._spec_zoomed = True
        
        # Spectrogram
        # Downsample FFT for visualization (using dB magnitude)
        spec_slice: np.ndarray = db_mag[:512]
        self.spectrogram_data = np.roll(self.spectrogram_data, -1, axis=0)
        self.spectrogram_data[-1, :] = spec_slice
        
        self.img_spectrogram.setImage(self.spectrogram_data, autoLevels=True)
        # Set rect to map data to correct freq range
        freq_max: float = float(xf[512] if len(xf) > 512 else xf[-1])
        self.img_spectrogram.setRect(pg.QtCore.QRectF(0, 0, 100, freq_max))
