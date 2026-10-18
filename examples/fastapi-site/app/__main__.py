"""Run the example with `python -m app`."""
import os

import uvicorn


def main() -> None:
    uvicorn.run(
        "app.main:app",
        host=os.environ.get("SYSTEMVIZ_HOST", "127.0.0.1"),
        port=int(os.environ.get("SYSTEMVIZ_PORT", "8000")),
        reload=os.environ.get("SYSTEMVIZ_RELOAD", "0") == "1",
        # the legacy `websockets` implementation is deprecated in websockets >= 14
        ws="websockets-sansio",
    )


if __name__ == "__main__":
    main()
