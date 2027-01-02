"""One immutable SQLite image shared by all readers of a low-disk worker."""
import sqlite3

import apsw


class _File:
    def __init__(self, data):
        self.data = data

    def xRead(self, amount, offset):
        return self.data[offset:offset + amount]

    def xFileSize(self):
        return len(self.data)

    def xDeviceCharacteristics(self):
        return apsw.SQLITE_IOCAP_IMMUTABLE

    def xSectorSize(self):
        return 4096

    def xFileControl(self, op, ptr):
        return False

    def xClose(self):
        pass


class _Reader(apsw.Connection):
    def execute(self, *args, **kwargs):
        try:
            return super().execute(*args, **kwargs)
        except apsw.SQLError as exc:
            # The candidate filter handles older snapshots via sqlite3's API.
            raise sqlite3.OperationalError(str(exc)) from exc


class MemorySnapshot(apsw.VFS):
    """Each connection has its own cursor and page cache, sharing the image.

    APSW unregisters the VFS on collection. An existing reader keeps a
    reference to its buffer even when the worker switches to a new digest.
    """
    def __init__(self, path, size, chunks):
        data = bytearray(size)
        view = memoryview(data)
        offset = 0
        for chunk in chunks:
            end = offset + len(chunk)
            if end > size:
                raise ValueError("Oversized search catalogue")
            view[offset:end] = chunk
            offset = end
        if offset != size or data[:16] != b"SQLite format 3\0":
            raise ValueError("Invalid search catalogue size or header")
        self.data = view.toreadonly()
        self.path = path
        self.name = f"studyplanner-{id(self)}"
        super().__init__(self.name, "", iVersion=1)

    def xOpen(self, name, flags):
        if not flags[0] & apsw.SQLITE_OPEN_MAIN_DB or not flags[0] & apsw.SQLITE_OPEN_READONLY:
            raise apsw.CantOpenError()
        flags[1] = apsw.SQLITE_OPEN_READONLY
        return _File(self.data)

    def connect(self):
        conn = _Reader("snapshot.sqlite", flags=apsw.SQLITE_OPEN_READONLY, vfs=self.name)
        conn.execute("PRAGMA temp_store=MEMORY")
        conn.execute("PRAGMA query_only=ON")
        return conn
