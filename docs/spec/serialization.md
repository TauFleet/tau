# Serialization

How an adaptor carries a TAF to its backend is its own (see [Protocol](protocol.md)). This is one
way, which `@sleepymug/tau/format` writes and reads, and the rpc and dummy adaptors use: the TAF as
a tar archive, in the restricted form of [arun's
archives](https://github.com/TauFleet/arun/blob/dev/docs/spec/serialization.md), with which a call
and a result travel beside it. It goes with a call of the TAF, before the call's own archive, and to
a registry; a result never holds it.

The archive is written and read in one pass, so a large file never has to be held whole.
`packTaf(taf)` writes it from the TAF's directory; `unpackTaf(bytes, dir)` reads it into `dir`,
checked as it comes, and gives the TAF, read from there as `loadTaf` reads it.

## The archive

A TAF's archive is a tar archive in the POSIX.1-2001 pax format, restricted as arun's are, which
holds one content, the TAF's directory, at `taf/`, followed by what it holds, under it:

- the directory, as [Directory](directory.md) has it, without its `.taf/` and what its `exclude`
  leaves out;
- each entry a directory, a regular file or a symlink, each directory before its contents, its name
  UTF-8, relative, with no empty, `.` or `..` component;
- each symlink relative, leading, through any further symlinks, all relative, to something that
  exists in the TAF;
- of each entry's header, a reader keeping the name, the type, the size, the permission bits
  (`mode & 0o777`) and a symlink's target, and ignoring the rest;
- ending with the two zero blocks tar ends with, and nothing but zero bytes after them.

A reader refuses an archive that breaks any of these, and a TAF that breaks the spec once read.

```
taf/
taf/PROMPT.md
taf/taf.json
taf/init.mts
taf/skills/
taf/skills/visas/
taf/skills/visas/SKILL.md
```

## Open

- A TAF from elsewhere: a call naming its TAF by a digest, for a runner that already holds it, which
  asks for a canonical digest of a directory.
- Whether times are kept, for a TAF whose programs rely on them.
