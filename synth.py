import numpy as np
import sounddevice as sd # type: ignore
import threading
from typing import List, Dict, Union, Any, TypedDict
from web.synth_core import SynthCore, VoiceConfig

class AudioEngine(SynthCore):
    def __init__(self, sample_rate: int = 44100) -> None:
        # Initialize the shared mathematical core
        super().__init__(sample_rate=sample_rate)
        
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

    def _audio_callback(self, outdata: np.ndarray, frames: int, time: Any, status: sd.CallbackFlags) -> None:
        # Generate the audio samples using the shared math engine
        out = self.generate_block(frames)
        
        outdata[:, 0] = out
        
        # Update local ring buffer for real-time PyQt desktop visualizers
        with self.buffer_lock:
            self.audio_buffer = np.roll(self.audio_buffer, -frames)
            self.audio_buffer[-frames:] = out
            
    def get_buffer(self) -> np.ndarray:
        with self.buffer_lock:
            return self.audio_buffer.copy()
