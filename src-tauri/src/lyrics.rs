use crate::config;
use crate::models::{LyricLine, LyricWord, LyricsResponse};
use base64::Engine as _;
use reqwest::Client;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::sync::OnceLock;
use std::time::Duration;

static LYRICS_HTTP: OnceLock<Client> = OnceLock::new();

fn lyrics_client() -> &'static Client {
    LYRICS_HTTP.get_or_init(|| {
        Client::builder()
            .user_agent("Rustify/1.2 (Sonora-Engine Lyrics Client)")
            .timeout(Duration::from_secs(8))
            .pool_max_idle_per_host(2)
            .pool_idle_timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

fn cache_file_for(artist: &str, track: &str) -> std::path::PathBuf {
    let mut hasher = Sha256::new();
    hasher.update(b"v2::");
    hasher.update(artist.to_lowercase().as_bytes());
    hasher.update(b"::");
    hasher.update(track.to_lowercase().as_bytes());
    let key = format!("{:x}", hasher.finalize());
    config::lyrics_cache_dir().join(format!("{}.json", &key[..24]))
}

pub fn parse_lrc(lrc: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    for raw_line in lrc.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut rest = trimmed;
        let mut timestamps = Vec::new();
        while rest.starts_with('[') {
            if let Some(close) = rest.find(']') {
                let tag = &rest[1..close];
                if let Some(ms) = parse_timestamp_ms(tag) {
                    timestamps.push(ms);
                    rest = &rest[close + 1..];
                    continue;
                }
            }
            break;
        }
        if timestamps.is_empty() {
            continue;
        }
        let (clean_text, words) = parse_enhanced_lrc_words(rest.trim());
        for ts in timestamps {
            let line_words = if words.is_empty() {
                Vec::new()
            } else {
                words.clone()
            };
            lines.push(LyricLine {
                time_ms: ts,
                text: clean_text.clone(),
                end_ms: None,
                words: line_words,
                romanized: None,
                background_text: None,
                is_background: false,
            });
        }
    }
    lines.sort_by_key(|l| l.time_ms);
    finalize_line_timings(&mut lines);
    lines
}

fn parse_enhanced_lrc_words(input: &str) -> (String, Vec<LyricWord>) {
    if !input.contains('<') {
        return (input.to_string(), Vec::new());
    }

    let mut segments: Vec<(u64, String)> = Vec::new();
    let mut full_text = String::new();
    let mut rest = input;
    let mut found_tag = false;

    while let Some(open) = rest.find('<') {
        let before = &rest[..open];
        if !before.is_empty() && !found_tag {
            full_text.push_str(before);
        } else if !before.is_empty() {
            if let Some(last) = segments.last_mut() {
                last.1.push_str(before);
                full_text.push_str(before);
            }
        }
        let after_open = &rest[open + 1..];
        if let Some(close) = after_open.find('>') {
            let tag = &after_open[..close];
            if let Some(ms) = parse_timestamp_ms(tag) {
                found_tag = true;
                segments.push((ms, String::new()));
                rest = &after_open[close + 1..];
                continue;
            }
        }
        full_text.push('<');
        rest = after_open;
    }

    if !rest.is_empty() {
        if let Some(last) = segments.last_mut() {
            last.1.push_str(rest);
        }
        full_text.push_str(rest);
    }

    if !found_tag || segments.is_empty() {
        return (input.to_string(), Vec::new());
    }

    let mut words = Vec::with_capacity(segments.len());
    for i in 0..segments.len() {
        let (start_ms, text) = &segments[i];
        if text.is_empty() {
            continue;
        }
        let end_ms = if i + 1 < segments.len() {
            segments[i + 1].0.max(*start_ms + 80)
        } else {
            start_ms + 450
        };
        words.push(LyricWord {
            start_ms: *start_ms,
            end_ms,
            text: text.clone(),
        });
    }

    (full_text.trim().to_string(), words)
}

pub fn parse_netease_yrc(yrc: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    for raw_line in yrc.lines() {
        let trimmed = raw_line.trim();
        if !trimmed.starts_with('[') {
            continue;
        }
        let Some(close) = trimmed.find(']') else {
            continue;
        };
        let header = &trimmed[1..close];
        let mut hparts = header.split(',');
        let Some(line_start) = hparts.next().and_then(|s| s.trim().parse::<u64>().ok()) else {
            continue;
        };
        let line_dur = hparts
            .next()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0);

        let mut rest = &trimmed[close + 1..];
        let mut words = Vec::new();
        let mut line_text = String::new();

        while let Some(open) = rest.find('(') {
            let prefix = &rest[..open];
            if !prefix.is_empty() {
                line_text.push_str(prefix);
            }
            let after_open = &rest[open + 1..];
            let Some(wclose) = after_open.find(')') else {
                break;
            };
            let meta = &after_open[..wclose];
            let mut mparts = meta.split(',');
            let w_start = mparts.next().and_then(|s| s.trim().parse::<u64>().ok());
            let w_dur = mparts.next().and_then(|s| s.trim().parse::<u64>().ok());
            rest = &after_open[wclose + 1..];

            let next_open = rest.find('(').unwrap_or(rest.len());
            let word_text = &rest[..next_open];
            rest = &rest[next_open..];

            if let (Some(ws), Some(wd)) = (w_start, w_dur) {
                if !word_text.is_empty() {
                    words.push(LyricWord {
                        start_ms: ws,
                        end_ms: ws + wd.max(50),
                        text: word_text.to_string(),
                    });
                }
            }
            line_text.push_str(word_text);
        }

        if !rest.is_empty() {
            line_text.push_str(rest);
        }

        let clean = line_text.trim().to_string();
        if clean.is_empty() && words.is_empty() {
            continue;
        }

        lines.push(LyricLine {
            time_ms: line_start,
            text: clean,
            end_ms: if line_dur > 0 {
                Some(line_start + line_dur)
            } else {
                None
            },
            words,
            romanized: None,
            background_text: None,
            is_background: false,
        });
    }

    lines.sort_by_key(|l| l.time_ms);
    finalize_line_timings(&mut lines);
    lines
}

fn finalize_line_timings(lines: &mut [LyricLine]) {
    for i in 0..lines.len() {
        if lines[i].end_ms.is_none() {
            let next_ts = if i + 1 < lines.len() {
                lines[i + 1].time_ms
            } else if let Some(last_w) = lines[i].words.last() {
                last_w.end_ms
            } else {
                lines[i].time_ms + 4_000
            };
            lines[i].end_ms = Some(next_ts.max(lines[i].time_ms));
        }
        if !lines[i].words.is_empty() {
            let line_end = lines[i].end_ms.unwrap_or(lines[i].time_ms + 4_000);
            if let Some(last_w) = lines[i].words.last_mut() {
                if last_w.end_ms > line_end && line_end > last_w.start_ms {
                    last_w.end_ms = line_end;
                }
            }
        }
    }
}

fn parse_timestamp_ms(tag: &str) -> Option<u64> {
    let parts: Vec<&str> = tag.split(':').collect();
    if parts.len() != 2 {
        return None;
    }
    let mins: u64 = parts[0].trim().parse().ok()?;
    let sec_parts: Vec<&str> = parts[1].trim().split('.').collect();
    let secs: u64 = sec_parts[0].parse().ok()?;
    let frac_ms: u64 = if sec_parts.len() >= 2 {
        let f = sec_parts[1];
        match f.len() {
            0 => 0,
            1 => f.parse::<u64>().ok()? * 100,
            2 => f.parse::<u64>().ok()? * 10,
            _ => f[..3].parse::<u64>().ok()?,
        }
    } else {
        0
    };
    Some(mins * 60_000 + secs * 1_000 + frac_ms)
}

pub fn romanize_line(text: &str) -> Option<String> {
    let needs_romanization = text.chars().any(|c| {
        ('\u{3040}'..='\u{30FF}').contains(&c) // Hiragana & Katakana
            || ('\u{AC00}'..='\u{D7A3}').contains(&c) // Hangul syllables
            || ('\u{0400}'..='\u{04FF}').contains(&c) // Cyrillic
    });
    if !needs_romanization {
        return None;
    }

    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len() * 2);
    let mut i = 0;

    while i < chars.len() {
        let ch = chars[i];

        // Korean Hangul Syllables (Revised Romanization)
        if ('\u{AC00}'..='\u{D7A3}').contains(&ch) {
            let code = (ch as u32) - 0xAC00;
            let lead = (code / 588) as usize;
            let vowel = ((code % 588) / 28) as usize;
            let tail = (code % 28) as usize;
            const LEADS: [&str; 19] = [
                "g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch",
                "k", "t", "p", "h",
            ];
            const VOWELS: [&str; 21] = [
                "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo",
                "u", "wo", "we", "wi", "yu", "eu", "ui", "i",
            ];
            const TAILS: [&str; 28] = [
                "", "k", "k", "ks", "n", "nj", "nh", "t", "l", "lk", "lm", "lb", "ls", "lt",
                "lp", "lh", "m", "p", "ps", "t", "ss", "ng", "t", "t", "k", "t", "p", "t",
            ];
            out.push_str(LEADS[lead]);
            out.push_str(VOWELS[vowel]);
            out.push_str(TAILS[tail]);
            i += 1;
            continue;
        }

        // Japanese Hiragana / Katakana (normalize Katakana U+30A1..=U+30F6 -> Hiragana U+3041..=U+3096)
        let norm = normalize_kana(ch);
        if norm == 'っ' {
            if let Some(&next_ch) = chars.get(i + 1) {
                if let Some(next_rom) = kana_to_hepburn(normalize_kana(next_ch), None) {
                    if let Some(first_cons) = next_rom.chars().next() {
                        if first_cons.is_ascii_alphabetic()
                            && !"aeiou".contains(first_cons)
                        {
                            out.push(first_cons);
                        }
                    }
                }
            }
            i += 1;
            continue;
        }
        if ch == 'ー' {
            if let Some(prev) = out.chars().last() {
                if "aeiou".contains(prev) {
                    out.push(prev);
                }
            }
            i += 1;
            continue;
        }
        if is_kana(norm) {
            let next_norm = chars.get(i + 1).map(|&c| normalize_kana(c));
            if let Some(next_k) = next_norm {
                if matches!(next_k, 'ゃ' | 'ゅ' | 'ょ' | 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ') {
                    if let Some(digraph) = kana_to_hepburn(norm, Some(next_k)) {
                        out.push_str(digraph);
                        i += 2;
                        continue;
                    }
                }
            }
            if let Some(rom) = kana_to_hepburn(norm, None) {
                out.push_str(rom);
                i += 1;
                continue;
            }
        }

        // Cyrillic -> Latin
        if let Some(cyr) = cyrillic_to_latin(ch) {
            out.push_str(cyr);
            i += 1;
            continue;
        }

        out.push(ch);
        i += 1;
    }

    let trimmed = out.trim().to_string();
    if trimmed.is_empty() || trimmed == text.trim() {
        None
    } else {
        Some(trimmed)
    }
}

fn is_kana(c: char) -> bool {
    ('\u{3041}'..='\u{3096}').contains(&c)
}

fn normalize_kana(c: char) -> char {
    if ('\u{30A1}'..='\u{30F6}').contains(&c) {
        char::from_u32((c as u32) - 0x60).unwrap_or(c)
    } else {
        c
    }
}

fn kana_to_hepburn(base: char, small: Option<char>) -> Option<&'static str> {
    if let Some(s) = small {
        return match (base, s) {
            ('き', 'ゃ') => Some("kya"),
            ('き', 'ゅ') => Some("kyu"),
            ('き', 'ょ') => Some("kyo"),
            ('ぎ', 'ゃ') => Some("gya"),
            ('ぎ', 'ゅ') => Some("gyu"),
            ('ぎ', 'ょ') => Some("gyo"),
            ('し', 'ゃ') => Some("sha"),
            ('し', 'ゅ') => Some("shu"),
            ('し', 'ょ') => Some("sho"),
            ('じ', 'ゃ') => Some("ja"),
            ('じ', 'ゅ') => Some("ju"),
            ('じ', 'ょ') => Some("jo"),
            ('ち', 'ゃ') => Some("cha"),
            ('ち', 'ゅ') => Some("chu"),
            ('ち', 'ょ') => Some("cho"),
            ('に', 'ゃ') => Some("nya"),
            ('に', 'ゅ') => Some("nyu"),
            ('に', 'ょ') => Some("nyo"),
            ('ひ', 'ゃ') => Some("hya"),
            ('ひ', 'ゅ') => Some("hyu"),
            ('ひ', 'ょ') => Some("hyo"),
            ('び', 'ゃ') => Some("bya"),
            ('び', 'ゅ') => Some("byu"),
            ('び', 'ょ') => Some("byo"),
            ('ぴ', 'ゃ') => Some("pya"),
            ('ぴ', 'ゅ') => Some("pyu"),
            ('ぴ', 'ょ') => Some("pyo"),
            ('み', 'ゃ') => Some("mya"),
            ('み', 'ゅ') => Some("myu"),
            ('み', 'ょ') => Some("myo"),
            ('り', 'ゃ') => Some("rya"),
            ('り', 'ゅ') => Some("ryu"),
            ('り', 'ょ') => Some("ryo"),
            ('ふ', 'ぁ') => Some("fa"),
            ('ふ', 'ぃ') => Some("fi"),
            ('ふ', 'ぇ') => Some("fe"),
            ('ふ', 'ぉ') => Some("fo"),
            ('て', 'ぃ') => Some("ti"),
            ('で', 'ぃ') => Some("di"),
            ('う', 'ぃ') => Some("wi"),
            ('う', 'ぇ') => Some("we"),
            ('う', 'ぉ') => Some("wo"),
            ('ゔ', 'ぁ') => Some("va"),
            ('ゔ', 'ぃ') => Some("vi"),
            ('ゔ', 'ぇ') => Some("ve"),
            ('ゔ', 'ぉ') => Some("vo"),
            _ => None,
        };
    }

    match base {
        'あ' | 'ぁ' => Some("a"),
        'い' | 'ぃ' => Some("i"),
        'う' | 'ぅ' => Some("u"),
        'え' | 'ぇ' => Some("e"),
        'お' | 'ぉ' => Some("o"),
        'か' => Some("ka"),
        'き' => Some("ki"),
        'く' => Some("ku"),
        'け' => Some("ke"),
        'こ' => Some("ko"),
        'が' => Some("ga"),
        'ぎ' => Some("gi"),
        'ぐ' => Some("gu"),
        'げ' => Some("ge"),
        'ご' => Some("go"),
        'さ' => Some("sa"),
        'し' => Some("shi"),
        'す' => Some("su"),
        'せ' => Some("se"),
        'そ' => Some("so"),
        'ざ' => Some("za"),
        'じ' => Some("ji"),
        'ず' => Some("zu"),
        'ぜ' => Some("ze"),
        'ぞ' => Some("zo"),
        'た' => Some("ta"),
        'ち' => Some("chi"),
        'つ' => Some("tsu"),
        'て' => Some("te"),
        'と' => Some("to"),
        'だ' => Some("da"),
        'ぢ' => Some("ji"),
        'づ' => Some("zu"),
        'で' => Some("de"),
        'ど' => Some("do"),
        'な' => Some("na"),
        'に' => Some("ni"),
        'ぬ' => Some("nu"),
        'ね' => Some("ne"),
        'の' => Some("no"),
        'は' => Some("ha"),
        'ひ' => Some("hi"),
        'ふ' => Some("fu"),
        'へ' => Some("he"),
        'ほ' => Some("ho"),
        'ば' => Some("ba"),
        'び' => Some("bi"),
        'ぶ' => Some("bu"),
        'べ' => Some("be"),
        'ぼ' => Some("bo"),
        'ぱ' => Some("pa"),
        'ぴ' => Some("pi"),
        'ぷ' => Some("pu"),
        'ぺ' => Some("pe"),
        'ぽ' => Some("po"),
        'ま' => Some("ma"),
        'み' => Some("mi"),
        'む' => Some("mu"),
        'め' => Some("me"),
        'も' => Some("mo"),
        'や' | 'ゃ' => Some("ya"),
        'ゆ' | 'ゅ' => Some("yu"),
        'よ' | 'ょ' => Some("yo"),
        'ら' => Some("ra"),
        'り' => Some("ri"),
        'る' => Some("ru"),
        'れ' => Some("re"),
        'ろ' => Some("ro"),
        'わ' | 'ゎ' => Some("wa"),
        'ゐ' => Some("wi"),
        'ゑ' => Some("we"),
        'を' => Some("wo"),
        'ん' => Some("n"),
        'ゔ' => Some("vu"),
        _ => None,
    }
}

fn cyrillic_to_latin(c: char) -> Option<&'static str> {
    match c {
        'А' => Some("A"),
        'Б' => Some("B"),
        'В' => Some("V"),
        'Г' => Some("G"),
        'Д' => Some("D"),
        'Е' => Some("E"),
        'Ё' => Some("Yo"),
        'Ж' => Some("Zh"),
        'З' => Some("Z"),
        'И' => Some("I"),
        'Й' => Some("Y"),
        'К' => Some("K"),
        'Л' => Some("L"),
        'М' => Some("M"),
        'Н' => Some("N"),
        'О' => Some("O"),
        'П' => Some("P"),
        'Р' => Some("R"),
        'С' => Some("S"),
        'Т' => Some("T"),
        'У' => Some("U"),
        'Ф' => Some("F"),
        'Х' => Some("Kh"),
        'Ц' => Some("Ts"),
        'Ч' => Some("Ch"),
        'Ш' => Some("Sh"),
        'Щ' => Some("Shch"),
        'Ъ' => Some(""),
        'Ы' => Some("Y"),
        'Ь' => Some(""),
        'Э' => Some("E"),
        'Ю' => Some("Yu"),
        'Я' => Some("Ya"),
        'а' => Some("a"),
        'б' => Some("b"),
        'в' => Some("v"),
        'г' => Some("g"),
        'д' => Some("d"),
        'е' => Some("e"),
        'ё' => Some("yo"),
        'ж' => Some("zh"),
        'з' => Some("z"),
        'и' => Some("i"),
        'й' => Some("y"),
        'к' => Some("k"),
        'л' => Some("l"),
        'м' => Some("m"),
        'н' => Some("n"),
        'о' => Some("o"),
        'п' => Some("p"),
        'р' => Some("r"),
        'с' => Some("s"),
        'т' => Some("t"),
        'у' => Some("u"),
        'ф' => Some("f"),
        'х' => Some("kh"),
        'ц' => Some("ts"),
        'ч' => Some("ch"),
        'ш' => Some("sh"),
        'щ' => Some("shch"),
        'ъ' => Some(""),
        'ы' => Some("y"),
        'ь' => Some(""),
        'э' => Some("e"),
        'ю' => Some("yu"),
        'я' => Some("ya"),
        'І' => Some("I"),
        'і' => Some("i"),
        'Ї' => Some("Yi"),
        'ї' => Some("yi"),
        'Є' => Some("Ye"),
        'є' => Some("ye"),
        _ => None,
    }
}

fn attach_romanizations(lines: &mut [LyricLine]) {
    for line in lines.iter_mut() {
        if line.romanized.is_none() && !line.text.trim().is_empty() {
            line.romanized = romanize_line(&line.text);
        }
    }
}

async fn fetch_lrclib(
    client: &Client,
    artist: &str,
    track: &str,
    album: Option<&str>,
    duration_ms: Option<u64>,
) -> Option<LyricsResponse> {
    let mut url = format!(
        "https://lrclib.net/api/get?artist_name={}&track_name={}",
        urlencoding::encode(artist),
        urlencoding::encode(track)
    );
    if let Some(alb) = album.filter(|a| !a.trim().is_empty()) {
        url.push_str(&format!("&album_name={}", urlencoding::encode(alb.trim())));
    }
    if let Some(dur) = duration_ms.filter(|&d| d > 0) {
        url.push_str(&format!("&duration={}", dur / 1000));
    }

    let mut payload: Option<Value> = None;
    if let Ok(resp) = client.get(&url).send().await {
        if resp.status().is_success() {
            payload = resp.json::<Value>().await.ok();
        }
    }

    if payload.is_none() {
        let simple_track = track.split(['(', '-', '[']).next().unwrap_or(track).trim();
        let search_url = format!(
            "https://lrclib.net/api/search?q={}",
            urlencoding::encode(&format!("{} {}", artist, simple_track))
        );
        if let Ok(resp) = client.get(&search_url).send().await {
            if resp.status().is_success() {
                if let Ok(arr) = resp.json::<Vec<Value>>().await {
                    payload = arr
                        .iter()
                        .find(|v| v.get("syncedLyrics").and_then(|s| s.as_str()).is_some())
                        .or_else(|| arr.first())
                        .cloned();
                }
            }
        }
    }

    let data = payload?;
    let instrumental = data
        .get("instrumental")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let synced_str = data.get("syncedLyrics").and_then(|v| v.as_str());
    let plain_str = data
        .get("plainLyrics")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let mut lines = synced_str.map(parse_lrc).unwrap_or_default();
    if lines.is_empty() && plain_str.is_none() && !instrumental {
        return None;
    }

    attach_romanizations(&mut lines);
    let word_synced = lines.iter().any(|l| !l.words.is_empty());

    Some(LyricsResponse {
        track_name: data
            .get("trackName")
            .and_then(|v| v.as_str())
            .unwrap_or(track)
            .to_string(),
        artist_name: data
            .get("artistName")
            .and_then(|v| v.as_str())
            .unwrap_or(artist)
            .to_string(),
        synced: !lines.is_empty(),
        word_synced,
        instrumental,
        lines,
        plain_lyrics: plain_str,
        source: "LRCLIB".to_string(),
    })
}

async fn fetch_netease(client: &Client, artist: &str, track: &str) -> Option<LyricsResponse> {
    let query = format!("{} {}", artist, track);
    let search_url = format!(
        "https://music.163.com/api/search/get?s={}&type=1&limit=3",
        urlencoding::encode(&query)
    );
    let resp = client
        .get(&search_url)
        .header("Referer", "https://music.163.com/")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    let song_id = body
        .pointer("/result/songs/0/id")
        .and_then(|v| v.as_u64())?;

    let lyric_url = format!(
        "https://music.163.com/api/song/lyric?os=pc&id={}&lv=-1&yv=-1",
        song_id
    );
    let lresp = client
        .get(&lyric_url)
        .header("Referer", "https://music.163.com/")
        .send()
        .await
        .ok()?;
    if !lresp.status().is_success() {
        return None;
    }
    let lbody: Value = lresp.json().await.ok()?;

    let yrc = lbody.pointer("/yrc/lyric").and_then(|v| v.as_str());
    let lrc = lbody.pointer("/lrc/lyric").and_then(|v| v.as_str());

    let mut lines = if let Some(y) = yrc.filter(|s| !s.trim().is_empty()) {
        let parsed = parse_netease_yrc(y);
        if parsed.is_empty() {
            lrc.map(parse_lrc).unwrap_or_default()
        } else {
            parsed
        }
    } else {
        lrc.map(parse_lrc).unwrap_or_default()
    };

    if lines.is_empty() {
        return None;
    }
    attach_romanizations(&mut lines);
    let word_synced = lines.iter().any(|l| !l.words.is_empty());

    Some(LyricsResponse {
        track_name: track.to_string(),
        artist_name: artist.to_string(),
        synced: true,
        word_synced,
        instrumental: false,
        lines,
        plain_lyrics: None,
        source: "NetEase".to_string(),
    })
}

async fn fetch_kugou(
    client: &Client,
    artist: &str,
    track: &str,
    duration_ms: Option<u64>,
) -> Option<LyricsResponse> {
    let keyword = format!("{} - {}", artist, track);
    let mut url = format!(
        "https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword={}",
        urlencoding::encode(&keyword)
    );
    if let Some(dur) = duration_ms.filter(|&d| d > 0) {
        url.push_str(&format!("&duration={}", dur));
    }

    let resp = client.get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    let candidate = body.get("candidates").and_then(|c| c.as_array())?.first()?;
    let id = candidate.get("id").and_then(|v| v.as_str())?;
    let accesskey = candidate.get("accesskey").and_then(|v| v.as_str())?;

    let dl_url = format!(
        "https://lyrics.kugou.com/download?ver=1&client=pc&id={}&accesskey={}&fmt=lrc&charset=utf8",
        urlencoding::encode(id),
        urlencoding::encode(accesskey)
    );
    let dl_resp = client.get(&dl_url).send().await.ok()?;
    if !dl_resp.status().is_success() {
        return None;
    }
    let dl_body: Value = dl_resp.json().await.ok()?;
    let content_b64 = dl_body.get("content").and_then(|v| v.as_str())?;
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(content_b64.trim())
        .ok()?;
    let lrc_text = String::from_utf8(decoded).ok()?;

    let mut lines = parse_lrc(&lrc_text);
    if lines.is_empty() {
        return None;
    }
    attach_romanizations(&mut lines);
    let word_synced = lines.iter().any(|l| !l.words.is_empty());

    Some(LyricsResponse {
        track_name: track.to_string(),
        artist_name: artist.to_string(),
        synced: true,
        word_synced,
        instrumental: false,
        lines,
        plain_lyrics: None,
        source: "Kugou".to_string(),
    })
}

pub fn try_load_local_lrc(local_audio_path: &str, artist: &str, track: &str) -> Option<LyricsResponse> {
    let audio_path = std::path::Path::new(local_audio_path.trim());
    let lrc_path = audio_path.with_extension("lrc");
    let raw = fs::read_to_string(&lrc_path).ok()?;
    let mut lines = parse_lrc(&raw);
    if lines.is_empty() {
        return None;
    }
    attach_romanizations(&mut lines);
    let word_synced = lines.iter().any(|l| !l.words.is_empty());
    Some(LyricsResponse {
        track_name: track.to_string(),
        artist_name: artist.to_string(),
        synced: true,
        word_synced,
        instrumental: false,
        lines,
        plain_lyrics: None,
        source: "Local .lrc".to_string(),
    })
}

pub async fn translate_lyrics_lines(
    lines: Vec<String>,
    target_lang: &str,
    ollama_url: Option<&str>,
    ollama_model: Option<&str>,
) -> Result<Vec<String>, String> {
    let lang = target_lang.trim();
    if lang.is_empty() || lines.is_empty() {
        return Ok(lines);
    }

    // Check translation disk cache first
    let mut hasher = Sha256::new();
    hasher.update(b"tr_v1::");
    hasher.update(lang.as_bytes());
    for l in &lines {
        hasher.update(l.as_bytes());
        hasher.update(b"\n");
    }
    let key = format!("{:x}", hasher.finalize());
    let cache_path = config::lyrics_cache_dir().join(format!("tr_{}.json", &key[..24]));
    if let Ok(raw) = fs::read_to_string(&cache_path) {
        if let Ok(cached) = serde_json::from_str::<Vec<String>>(&raw) {
            if cached.len() == lines.len() {
                return Ok(cached);
            }
        }
    }

    let client = lyrics_client();

    // 1. Optional local Ollama translation (Sonora AI translation)
    if let Some(base) = ollama_url.map(str::trim).filter(|s| !s.is_empty()) {
        let model = ollama_model
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("llama3.2");
        let joined = lines
            .iter()
            .enumerate()
            .map(|(i, l)| format!("{}|{}", i, l))
            .collect::<Vec<_>>()
            .join("\n");
        let prompt = format!(
            "Translate each numbered song lyric line into language code '{}'. Preserve exact numbering 'N|translated line', keep the exact same number of lines, no explanations:\n{}",
            lang, joined
        );
        let endpoint = format!("{}/api/generate", base.trim_end_matches('/'));
        if let Ok(resp) = client
            .post(&endpoint)
            .json(&serde_json::json!({
                "model": model,
                "prompt": prompt,
                "stream": false
            }))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(body) = resp.json::<Value>().await {
                    if let Some(txt) = body.get("response").and_then(|v| v.as_str()) {
                        let mut out = vec![String::new(); lines.len()];
                        let mut matched = 0usize;
                        for raw_line in txt.lines() {
                            if let Some((idx_s, tr_s)) = raw_line.split_once('|') {
                                if let Ok(idx) = idx_s.trim().parse::<usize>() {
                                    if idx < out.len() {
                                        out[idx] = tr_s.trim().to_string();
                                        matched += 1;
                                    }
                                }
                            }
                        }
                        if matched >= lines.len() / 2 {
                            for (i, item) in out.iter_mut().enumerate() {
                                if item.is_empty() {
                                    *item = lines[i].clone();
                                }
                            }
                            if let Ok(js) = serde_json::to_string(&out) {
                                let _ = config::write_atomic(&cache_path, js.as_bytes());
                            }
                            return Ok(out);
                        }
                    }
                }
            }
        }
    }

    // 2. Fast zero-config batched translation via Google Translate free endpoint
    let mut translated: Vec<String> = Vec::with_capacity(lines.len());
    for chunk in lines.chunks(28) {
        let joined = chunk.join("\n");
        let url = format!(
            "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl={}&dt=t&q={}",
            urlencoding::encode(lang),
            urlencoding::encode(&joined)
        );
        let resp = client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("No se pudo traducir la letra: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!("El traductor respondió HTTP {}", resp.status()));
        }
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        let mut combined = String::new();
        if let Some(segs) = body.get(0).and_then(|v| v.as_array()) {
            for seg in segs {
                if let Some(part) = seg.get(0).and_then(|v| v.as_str()) {
                    combined.push_str(part);
                }
            }
        }
        let split_lines: Vec<String> = combined.lines().map(|s| s.trim().to_string()).collect();
        for (idx, orig) in chunk.iter().enumerate() {
            let tr = split_lines
                .get(idx)
                .cloned()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| orig.clone());
            translated.push(tr);
        }
    }

    if let Ok(js) = serde_json::to_string(&translated) {
        let _ = config::write_atomic(&cache_path, js.as_bytes());
    }
    Ok(translated)
}

#[allow(dead_code)]
pub async fn fetch_lyrics(
    artist: &str,
    track: &str,
    album: Option<&str>,
    duration_ms: Option<u64>,
) -> Result<LyricsResponse, String> {
    fetch_lyrics_with_local_path(artist, track, album, duration_ms, None).await
}

pub async fn fetch_lyrics_with_local_path(
    artist: &str,
    track: &str,
    album: Option<&str>,
    duration_ms: Option<u64>,
    local_path: Option<&str>,
) -> Result<LyricsResponse, String> {
    let clean_artist = artist.trim();
    let clean_track = track.trim();
    if clean_track.is_empty() {
        return Err("No hay canción reproduciéndose.".to_string());
    }

    // 0. Check external sidecar `.lrc` file next to local audio files (Sonora feature!)
    if let Some(lp) = local_path.filter(|s| !s.trim().is_empty()) {
        if let Some(local_lrc) = try_load_local_lrc(lp, clean_artist, clean_track) {
            return Ok(local_lrc);
        }
    }

    let cache_path = cache_file_for(clean_artist, clean_track);
    if let Ok(raw) = fs::read_to_string(&cache_path) {
        if let Ok(mut cached) = serde_json::from_str::<LyricsResponse>(&raw) {
            attach_romanizations(&mut cached.lines);
            return Ok(cached);
        }
    }

    let client = lyrics_client();

    // Waterfall: LRCLIB -> NetEase (word-synced YRC / LRC) -> Kugou
    let result = if let Some(res) =
        fetch_lrclib(client, clean_artist, clean_track, album, duration_ms).await
    {
        if res.synced || res.instrumental {
            res
        } else if let Some(ne) = fetch_netease(client, clean_artist, clean_track).await {
            ne
        } else if let Some(kg) = fetch_kugou(client, clean_artist, clean_track, duration_ms).await {
            kg
        } else {
            res
        }
    } else if let Some(ne) = fetch_netease(client, clean_artist, clean_track).await {
        ne
    } else if let Some(kg) = fetch_kugou(client, clean_artist, clean_track, duration_ms).await {
        kg
    } else {
        LyricsResponse {
            track_name: clean_track.to_string(),
            artist_name: clean_artist.to_string(),
            synced: false,
            word_synced: false,
            instrumental: false,
            lines: Vec::new(),
            plain_lyrics: None,
            source: "lrclib".to_string(),
        }
    };

    if result.synced || result.plain_lyrics.is_some() || result.instrumental {
        if let Ok(json) = serde_json::to_string(&result) {
            let _ = fs::write(&cache_path, json);
        }
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_enhanced_lrc_word_timestamps() {
        let lrc = "[00:12.50]<00:12.50>Hello <00:13.10>world\n[00:15.00]Next line";
        let lines = parse_lrc(lrc);
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].time_ms, 12_500);
        assert_eq!(lines[0].end_ms, Some(15_000));
        assert_eq!(lines[0].text, "Hello world");
        assert_eq!(lines[0].words.len(), 2);
        assert_eq!(lines[0].words[0].start_ms, 12_500);
        assert_eq!(lines[0].words[0].end_ms, 13_100);
        assert_eq!(lines[0].words[0].text, "Hello ");
        assert_eq!(lines[0].words[1].text, "world");
    }

    #[test]
    fn parses_netease_yrc_word_sync() {
        let yrc = "[1000,2500](1000,500,0)So(1500,800,0)no(2300,1200,0)ra";
        let lines = parse_netease_yrc(yrc);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].time_ms, 1_000);
        assert_eq!(lines[0].end_ms, Some(3_500));
        assert_eq!(lines[0].text, "Sonora");
        assert_eq!(lines[0].words.len(), 3);
        assert_eq!(lines[0].words[1].start_ms, 1_500);
        assert_eq!(lines[0].words[1].end_ms, 2_300);
    }

    #[test]
    fn romanizes_japanese_korean_and_cyrillic() {
        assert_eq!(
            romanize_line("さくら シャワー").as_deref(),
            Some("sakura shawaa")
        );
        assert_eq!(
            romanize_line("안녕 세상").as_deref(),
            Some("annyeong sesang")
        );
        assert_eq!(
            romanize_line("Привет мир").as_deref(),
            Some("Privet mir")
        );
        assert_eq!(romanize_line("Plain English lyrics"), None);
    }
}
