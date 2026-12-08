# file.checksum

Computes a lowercase hexadecimal SHA-256 digest over the original bytes of a file
available to the workflow run, including binary files such as ZIP archives.
Bind a `FileRef` to `file` and read `sha256`, `byte_size` and `file_id` from the
`out` port. The size is measured from the stored bytes.

The step reads through the workflow file service. The run must own the file or
have received it as input. An inaccessible or missing file returns
`FILE_NOT_FOUND`. The default ceiling is 25,000,000 bytes and the step author
can lower it with `max_bytes`. A larger file returns `FILE_TOO_LARGE`.
