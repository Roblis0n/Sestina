"""Output adapter inside LPAC. This is NOT the security boundary.

Windows denies all direct disk writes and networking. The adapter offers four
bounded in-memory output slots through open/io.open/pathlib. Artifacts leave
only through the launcher's capped pipe and remain untrusted candidates.
"""
import base64
import builtins
import io
import json
import os
import sys

script, data, maximum = sys.argv[1], sys.argv[2], int(sys.argv[3])
names = {"statistics.json", "result.json", "result.csv", "result.txt"}
outputs = {}
real_open, real_io_open = builtins.open, io.open
result_stream = os.fdopen(os.dup(1), "w", encoding="utf-8", closefd=True)


class Slot(io.BytesIO):
    def __init__(self, name, value):
        self.name = name
        super().__init__(value)

    def write(self, value):
        size = max(len(self.getvalue()), self.tell() + len(value))
        total = sum(len(v) for k, v in outputs.items() if k != self.name) + size
        if size > maximum or total > maximum:
            raise OSError("output_limit_exceeded")
        result = super().write(value)
        outputs[self.name] = self.getvalue()
        return result

    def truncate(self, size=None):
        size = self.tell() if size is None else size
        if size > maximum:
            raise OSError("output_limit_exceeded")
        result = super().truncate(size)
        outputs[self.name] = self.getvalue()
        return result

    def close(self):
        if not self.closed:
            outputs[self.name] = self.getvalue()
        super().close()


def open_slot(file, mode="r", buffering=-1, encoding=None, errors=None, newline=None, closefd=True, opener=None):
    if isinstance(file, (str, bytes, os.PathLike)):
        path = os.fsdecode(file).replace("\\", "/")
        name = path[len("/output/"):] if path.startswith("/output/") else None
        if name in names:
            if opener is not None or any(c not in "rwaxbt+" for c in mode):
                raise ValueError("unsupported_output_mode")
            if "x" in mode and name in outputs:
                raise FileExistsError(name)
            if "r" in mode and name not in outputs:
                raise FileNotFoundError(name)
            value = b"" if "w" in mode or "x" in mode else outputs.get(name, b"")
            outputs[name] = value
            slot = Slot(name, value)
            if "a" in mode:
                slot.seek(0, 2)
            return slot if "b" in mode else io.TextIOWrapper(slot, encoding=encoding or "utf-8", errors=errors, newline=newline, write_through=True)
    return real_open(file, mode, buffering, encoding, errors, newline, closefd, opener)


builtins.open = io.open = open_slot
sys.argv = [script, data, "/output/statistics.json"]
exit_code, reason = 0, None
try:
    with real_open(script, "r", encoding="utf-8") as source:
        code = compile(source.read(), script, "exec")
    exec(code, {"__name__": "__main__", "__file__": script})
except SystemExit as error:
    exit_code = error.code if isinstance(error.code, int) else 1
except MemoryError:
    exit_code, reason = 1, "memory_limit_exceeded"
except ModuleNotFoundError:
    exit_code, reason = 1, "analysis_dependency_missing"
except BaseException as error:
    exit_code = 1
    reason = "output_limit_exceeded" if str(error) == "output_limit_exceeded" else "analysis_process_failed"

packet = {"exitCode": exit_code, "reason": reason, "artifacts": [
    {"name": name, "base64": base64.b64encode(value).decode("ascii")}
    for name, value in sorted(outputs.items()) if value
]}
result_stream.write("\nSESTINA_ANALYSIS_RESULT:" + json.dumps(packet, separators=(",", ":")) + "\n")
result_stream.flush()
sys.exit(exit_code)
