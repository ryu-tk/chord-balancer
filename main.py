import sys
from PyQt6.QtWidgets import QApplication
from synth import AudioEngine
from ui import SynthUI

def main() -> None:
    app: QApplication = QApplication(sys.argv)
    
    # Initialize Audio Engine
    engine: AudioEngine = AudioEngine(sample_rate=44100)
    
    # Initialize UI
    window: SynthUI = SynthUI(engine)
    window.show()
    
    # Run application
    exit_code: int = app.exec()
    engine.stop()
    sys.exit(exit_code)

if __name__ == '__main__':
    main()
