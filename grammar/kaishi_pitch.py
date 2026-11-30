"""Parse Japanese pitch-accent HTML from Kaishi 1.5k into Kiku downstep positions."""

from __future__ import annotations

from html.parser import HTMLParser
import json
from pathlib import Path

SMALL_KANA = frozenset("ャュョァィゥェォヮゃゅょぁぃぅぇぉゎ")
PATTERN_SEPARATORS = frozenset("・･,、/;；|｜\n\r")
_VOID_TAGS = frozenset({"br", "hr", "img", "wbr", "input", "meta", "link"})


def is_kana(ch: str) -> bool:
    """Return True if *ch* is a hiragana/katakana character or prolonged sound mark."""
    code = ord(ch)
    return (
        0x3041 <= code <= 0x3096
        or 0x30A1 <= code <= 0x30FA
        or code == 0x30FC
    )


def count_moras(text: str) -> int:
    """Count moras in *text*.

    Every kana counts as one mora except small ャュョァィゥェォヮ (and hiragana
    equivalents), which merge with the preceding kana. ッ, ン, and ー each count
    as one mora. Non-kana characters are ignored.
    """
    count = 0
    has_prev_kana = False
    for ch in text:
        if not is_kana(ch):
            continue
        if ch in SMALL_KANA and has_prev_kana:
            continue
        count += 1
        has_prev_kana = True
    return count


class _Node:
    __slots__ = ("tag", "attrs", "children", "text")

    def __init__(
        self,
        tag: str | None = None,
        attrs: dict[str, str] | None = None,
        text: str = "",
    ) -> None:
        self.tag = tag
        self.attrs = attrs if attrs is not None else {}
        self.children: list[_Node] = []
        self.text = text


class _DOMBuilder(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = _Node(tag="root")
        self._stack: list[_Node] = [self.root]

    def handle_starttag(
        self, tag: str, attrs: list[tuple[str, str | None]]
    ) -> None:
        tag_l = tag.lower()
        attr_dict = {k.lower(): (v or "") for k, v in attrs}
        node = _Node(tag=tag_l, attrs=attr_dict)
        self._stack[-1].children.append(node)
        if tag_l not in _VOID_TAGS:
            self._stack.append(node)

    def handle_startendtag(
        self, tag: str, attrs: list[tuple[str, str | None]]
    ) -> None:
        tag_l = tag.lower()
        attr_dict = {k.lower(): (v or "") for k, v in attrs}
        node = _Node(tag=tag_l, attrs=attr_dict)
        self._stack[-1].children.append(node)

    def handle_endtag(self, tag: str) -> None:
        tag_l = tag.lower()
        for idx in range(len(self._stack) - 1, 0, -1):
            if self._stack[idx].tag == tag_l:
                del self._stack[idx:]
                break

    def handle_data(self, data: str) -> None:
        if data:
            self._stack[-1].children.append(_Node(tag=None, text=data))


def _parse_style(style: str) -> dict[str, str]:
    props: dict[str, str] = {}
    for decl in style.split(";"):
        if ":" in decl:
            key, val = decl.split(":", 1)
            key = key.strip().lower()
            val = val.strip().lower()
            if key:
                props[key] = val
    return props


def _has_border_top(props: dict[str, str]) -> bool:
    style = props.get("border-top-style", "")
    if style and style not in ("none", "hidden"):
        return True
    width = props.get("border-top-width", "")
    if width and width not in ("0", "0px", "0em", "0rem", "none"):
        return True
    shorthand = props.get("border-top", "")
    if shorthand and "none" not in shorthand and shorthand != "0":
        return True
    return False


def _has_border_right(props: dict[str, str]) -> bool:
    style = props.get("border-right-style", "")
    if style and style not in ("none", "hidden"):
        return True
    width = props.get("border-right-width", "")
    if width and width not in ("0", "0px", "0em", "0rem", "none"):
        return True
    shorthand = props.get("border-right", "")
    if shorthand and "none" not in shorthand and shorthand != "0":
        return True
    return False


def _has_text_overline(props: dict[str, str]) -> bool:
    for prop in ("text-decoration", "text-decoration-line"):
        val = props.get(prop, "")
        if "overline" in val.split():
            return True
    return False


def _node_text(node: _Node) -> str:
    if node.tag is None:
        return node.text
    return "".join(_node_text(child) for child in node.children)


def _is_overline_overlay(node: _Node) -> bool:
    if node.tag is None:
        return False
    props = _parse_style(node.attrs.get("style", ""))
    if not _has_border_top(props):
        return False
    return _node_text(node).strip() == ""


class _PatternState:
    __slots__ = (
        "mora_count",
        "has_prev_kana",
        "has_high",
        "downsteps",
        "has_any_text",
    )

    def __init__(self) -> None:
        self.mora_count: int = 0
        self.has_prev_kana: bool = False
        self.has_high: bool = False
        self.downsteps: list[int] = []
        self.has_any_text: bool = False

    def feed_char(self, ch: str) -> None:
        if not ch.isspace():
            self.has_any_text = True
        if not is_kana(ch):
            return
        if ch in SMALL_KANA and self.has_prev_kana:
            return
        self.mora_count += 1
        self.has_prev_kana = True


def _walk(node: _Node, patterns: list[_PatternState]) -> None:
    if node.tag is None:
        for ch in node.text:
            if ch in PATTERN_SEPARATORS:
                if patterns[-1].has_any_text or patterns[-1].mora_count > 0:
                    patterns.append(_PatternState())
            else:
                patterns[-1].feed_char(ch)
        return

    if node.tag == "br":
        if patterns[-1].has_any_text or patterns[-1].mora_count > 0:
            patterns.append(_PatternState())
        return

    overlays = [c for c in node.children if _is_overline_overlay(c)]
    if overlays:
        is_drop = any(
            _has_border_right(_parse_style(c.attrs.get("style", "")))
            for c in overlays
        )
        before_mora = patterns[-1].mora_count
        before_len = len(patterns)
        for child in node.children:
            if not _is_overline_overlay(child):
                _walk(child, patterns)
        if (
            len(patterns) == before_len and patterns[-1].mora_count > before_mora
        ) or (len(patterns) > before_len and patterns[-1].mora_count > 0):
            patterns[-1].has_high = True
            if is_drop:
                patterns[-1].downsteps.append(patterns[-1].mora_count)
        return

    props = _parse_style(node.attrs.get("style", ""))
    if _has_text_overline(props) or _has_border_top(props):
        is_drop = _has_border_right(props)
        before_mora = patterns[-1].mora_count
        before_len = len(patterns)
        for child in node.children:
            _walk(child, patterns)
        if (
            len(patterns) == before_len and patterns[-1].mora_count > before_mora
        ) or (len(patterns) > before_len and patterns[-1].mora_count > 0):
            patterns[-1].has_high = True
            if is_drop:
                patterns[-1].downsteps.append(patterns[-1].mora_count)
        return

    for child in node.children:
        _walk(child, patterns)


def _evaluate_pattern(state: _PatternState) -> str | None:
    if state.mora_count == 0:
        return None
    if len(state.downsteps) > 1:
        return None
    if len(state.downsteps) == 1:
        return str(state.downsteps[0])
    if state.has_high or state.mora_count == 1:
        return "0"
    return None


def parse_pitch_patterns(pitch_html: str) -> list[tuple[str, int]] | None:
    """Parse *pitch_html* into a list of ``(position, mora_count)`` pairs.

    Returns ``[]`` for empty/whitespace input, and ``None`` if any non-empty
    pattern is unparseable.
    """
    if not pitch_html or not pitch_html.strip():
        return []

    builder = _DOMBuilder()
    builder.feed(pitch_html)
    builder.close()

    patterns: list[_PatternState] = [_PatternState()]
    _walk(builder.root, patterns)

    active = [p for p in patterns if p.has_any_text or p.mora_count > 0]
    if not active:
        return None

    results: list[tuple[str, int]] = []
    for state in active:
        pos = _evaluate_pattern(state)
        if pos is None:
            return None
        results.append((pos, state.mora_count))
    return results


def pitch_position(pitch_html: str) -> str:
    """Extract Kiku pitch-accent downstep position(s) from *pitch_html*.

    Returns ``"0"`` for heiban, ``"N"`` for a downstep after mora ``N``,
    comma-separated unique values in order when multiple patterns are present,
    or ``""`` if empty or unparseable.
    """
    parsed = parse_pitch_patterns(pitch_html)
    if not parsed:
        return ""
    seen: set[str] = set()
    ordered: list[str] = []
    for pos, _ in parsed:
        if pos not in seen:
            seen.add(pos)
            ordered.append(pos)
    return ",".join(ordered)


def _reading_mora_counts(reading: str) -> list[int]:
    parts: list[str] = []
    buf: list[str] = []
    for ch in reading:
        if ch in PATTERN_SEPARATORS:
            parts.append("".join(buf))
            buf = []
        else:
            buf.append(ch)
    parts.append("".join(buf))
    return [m for part in parts if (m := count_moras(part)) > 0]


def main() -> None:
    base_dir = Path(__file__).resolve().parent
    input_path = base_dir / "kaishi_pitch.json"
    output_path = base_dir / "kaishi_pitch_positions.json"

    with input_path.open("r", encoding="utf-8") as f:
        entries = json.load(f)

    positions: dict[str, str] = {}
    parsed_count = 0
    empty_count = 0
    unparseable_count = 0
    multi_pattern_count = 0
    sample_rows: list[tuple[str, str, str]] = []
    mismatches: list[tuple[int, str, str, list[int], list[int], str]] = []

    for row in entries:
        note_id = row["noteId"]
        word = row.get("word", "")
        reading = row.get("reading", "")
        pitch_html = row.get("pitch_html", "")

        if not pitch_html or not pitch_html.strip():
            empty_count += 1
            positions[str(note_id)] = ""
            continue

        parsed = parse_pitch_patterns(pitch_html)
        if not parsed:
            unparseable_count += 1
            positions[str(note_id)] = ""
            continue

        pos = pitch_position(pitch_html)
        positions[str(note_id)] = pos
        parsed_count += 1
        if "," in pos:
            multi_pattern_count += 1
        if len(sample_rows) < 15:
            sample_rows.append((word, reading, pos))

        reading_moras = _reading_mora_counts(reading)
        pitch_moras = [m for _, m in parsed]
        if not reading_moras or any(m not in reading_moras for m in pitch_moras):
            mismatches.append(
                (note_id, word, reading, reading_moras, pitch_moras, pos)
            )

    with output_path.open("w", encoding="utf-8") as f:
        json.dump(positions, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print(f"Total: {len(entries)}")
    print(f"Parsed: {parsed_count}")
    print(f"Empty: {empty_count}")
    print(f"Unparseable: {unparseable_count}")
    print(f"Multi-pattern: {multi_pattern_count}")
    print("\nSample rows (word, reading, position):")
    for word, reading, pos in sample_rows:
        print(f"  {word}\t{reading}\t{pos}")

    print(f"\nMora-count mismatches: {len(mismatches)}")
    for note_id, word, reading, r_moras, p_moras, pos in mismatches[:10]:
        print(
            f"  noteId={note_id} word={word!r} reading={reading!r} "
            f"reading_moras={r_moras} pitch_moras={p_moras} position={pos!r}"
        )


if __name__ == "__main__":
    main()
