"""AST standalone source preview entry point."""
import sys
from pathlib import Path
root=Path(__file__).resolve().parent
sys.path.insert(0,str(root))
if __name__=='__main__':
    from core.cli import main
    raise SystemExit(main())
