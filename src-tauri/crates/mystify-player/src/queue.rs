//! Which song comes next: the playing context, the queue, shuffle, repeat and autoplay.
use super::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SmartSlot {
    Context(usize),
    Smart(usize),
}

/// Pure queue/context state machine, independent of audio I/O.
pub struct QueueModel {
    pub(crate) listening: listening::Listening,
    pub context_tracks: Vec<Track>,
    pub context_label: String,
    pub context_uri: String,
    pub context_index: usize,
    pub shuffle: bool,
    pub repeat: RepeatMode,
    pub(crate) shuffle_order: Vec<usize>,
    pub(crate) shuffle_pos: usize,
    pub(crate) smart_tracks: Vec<Track>,
    pub(crate) smart_order: Vec<SmartSlot>,
    pub(crate) smart_pos: usize,
    pub(crate) smart_current: Option<usize>,
    pub(crate) smart_played: HashSet<usize>,
    pub(crate) smart_removed: HashSet<usize>,
    pub up_next: Vec<Track>,
    pub auto_advance: bool,
    pub(crate) autoplay_tracks: Vec<Track>,
    pub(crate) autoplay_next: usize,
    pub(crate) autoplay_current: Option<usize>,
    pub(crate) autoplay_origin: HashMap<String, usize>,
    pub(crate) autoplay_origin_seq: usize,
    pub(crate) seen_uris: HashSet<String>,
    pub(crate) before_dj: Option<(bool, RepeatMode, bool)>,
    pub(crate) revision: u64,
    pub(crate) skip_dj_speech: bool,
    pub(crate) blocked_artists: HashSet<String>,
    pub(crate) mix_context: String,
    pub(crate) blends: HashMap<(String, String), Blend>,
    pub(crate) gapless: bool,
    pub(crate) crossfade_ms: u64,
    pub(crate) keep_queue: bool,
}

impl Default for QueueModel {
    fn default() -> Self {
        Self {
            listening: Default::default(),
            context_tracks: Vec::new(),
            context_label: String::new(),
            context_uri: String::new(),
            context_index: 0,
            shuffle: false,
            repeat: RepeatMode::Off,
            shuffle_order: Vec::new(),
            shuffle_pos: 0,
            smart_tracks: Vec::new(),
            smart_order: Vec::new(),
            smart_pos: 0,
            smart_current: None,
            smart_played: HashSet::new(),
            smart_removed: HashSet::new(),
            up_next: Vec::new(),
            auto_advance: true,
            autoplay_tracks: Vec::new(),
            autoplay_next: 0,
            autoplay_current: None,
            autoplay_origin: HashMap::new(),
            autoplay_origin_seq: 0,
            seen_uris: HashSet::new(),
            before_dj: None,
            revision: 0,
            skip_dj_speech: false,
            blocked_artists: HashSet::new(),
            mix_context: String::new(),
            blends: HashMap::new(),
            gapless: false,
            crossfade_ms: 0,
            keep_queue: false,
        }
    }
}

pub(crate) fn time_seed(extra: usize) -> u64 {
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x9E37_79B9_7F4A_7C15);
    let seq = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    nanos
        ^ seq.wrapping_mul(0xBF58_476D_1CE4_E5B9)
        ^ ((extra as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15))
        ^ 0xA5A5_5A5A_1234_5678
}

pub(crate) fn shuffle_with_seed(rest: &mut [usize], mut seed: u64) {
    if seed == 0 {
        seed = 0x9E37_79B9_7F4A_7C15;
    }
    for i in (1..rest.len()).rev() {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        let j = (seed as usize) % (i + 1);
        rest.swap(i, j);
    }
}

impl QueueModel {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_blocked_artists(&mut self, artists: Vec<String>) {
        self.blocked_artists = artists.into_iter().collect();
    }

    pub(crate) fn is_blocked(&self, track: &Track) -> bool {
        self.listening.is_snoozed(&track.uri) || track
            .artists
            .iter()
            .any(|a| !a.uri.is_empty() && self.blocked_artists.contains(&a.uri))
    }

    pub fn set_context(&mut self, label: String, uri: String, tracks: Vec<Track>, start: usize) {
        if tracks.is_empty() { return; }
        let same_shuffled_context = self.shuffle
            && !uri.is_empty()
            && self.context_uri == uri
            && self.shuffle_order.len() == self.context_tracks.len()
            && self.context_tracks.len() == tracks.len()
            && self
                .context_tracks
                .iter()
                .zip(&tracks)
                .all(|(a, b)| a.uri == b.uri);
        if same_shuffled_context {
            let idx = start.min(tracks.len() - 1);
            self.context_label = label;
            self.context_tracks = tracks;
            self.context_index = idx;
            self.smart_current = None;
            if !self.keep_queue {
                self.up_next.clear();
            }
            self.autoplay_tracks.clear();
            self.autoplay_next = 0;
            self.autoplay_current = None;
            self.autoplay_origin.clear();
            self.autoplay_origin_seq = 0;
            self.revision = self.revision.wrapping_add(1);
            if let Some(pos) = self.shuffle_order.iter().position(|&i| i == idx) {
                if pos > self.shuffle_pos {
                    // Place the chosen unplayed track right after the current slot without
                    // resetting shuffle_pos or re-adding already-played tracks.
                    let next_pos = (self.shuffle_pos + 1).min(self.shuffle_order.len() - 1);
                    self.shuffle_order.swap(next_pos, pos);
                    self.shuffle_pos = next_pos;
                } else if pos < self.shuffle_pos {
                    // Move an already-played track to the current slot while keeping the
                    // remaining unplayed tail intact.
                    let chosen = self.shuffle_order.remove(pos);
                    self.shuffle_order.insert(self.shuffle_pos, chosen);
                }
            }
            if self.smart_active() {
                if let Some(pos) = self
                    .smart_order
                    .iter()
                    .position(|&slot| slot == SmartSlot::Context(idx))
                {
                    if pos > self.smart_pos {
                        let next_pos = (self.smart_pos + 1).min(self.smart_order.len() - 1);
                        self.smart_order.swap(next_pos, pos);
                        self.smart_pos = next_pos;
                    } else if pos < self.smart_pos {
                        let chosen = self.smart_order.remove(pos);
                        self.smart_order.insert(self.smart_pos, chosen);
                    }
                }
            }
            return;
        }
        self.replace_context(label, uri, tracks, start);
        self.reset_shuffle(self.context_index);
    }

    /// Restoring a session replaces the context too, but reuses its saved order.
    pub(crate) fn replace_context(&mut self, label: String, uri: String, tracks: Vec<Track>, start: usize) {
        let len = tracks.len();
        let mut start = start.min(len - 1);
        if uri == mystify_core::dj::URI {
            if self.skip_dj_speech {
                start = (start..len).find(|i| tracks[*i].narration.is_none()).unwrap_or(start);
            }
            self.before_dj.get_or_insert((self.shuffle, self.repeat, self.auto_advance));
            self.shuffle = false;
            self.repeat = RepeatMode::Off;
            self.auto_advance = true;
        } else if let Some((shuffle, repeat, advance)) = self.before_dj.take() {
            self.shuffle = shuffle;
            self.repeat = repeat;
            self.auto_advance = advance;
        }
        self.listening.begin_context(&uri, &mut self.shuffle);
        self.revision = self.revision.wrapping_add(1);
        self.context_tracks = tracks;
        self.context_label = label;
        self.context_uri = uri;
        self.context_index = start;
        if !self.keep_queue {
            self.up_next.clear();
        }
        self.smart_tracks.clear();
        self.smart_order.clear();
        self.smart_pos = 0;
        self.smart_current = None;
        self.smart_played.clear();
        self.smart_removed.clear();
        self.autoplay_tracks.clear();
        self.autoplay_next = 0;
        self.autoplay_current = None;
        self.autoplay_origin.clear();
        self.autoplay_origin_seq = 0;
        self.seen_uris.clear();
        for t in &self.context_tracks {
            if !t.uri.is_empty() {
                self.seen_uris.insert(t.uri.clone());
            }
        }
    }

    pub fn set_single(&mut self, track: Track) {
        self.set_context("Single".into(), String::new(), vec![track], 0);
    }

    pub(crate) fn append_dj(&mut self, revision: u64, tracks: Vec<Track>) {
        if self.context_uri != mystify_core::dj::URI || self.revision != revision {
            return;
        }
        self.revision = self.revision.wrapping_add(1);
        // Keep a short rewind history without retaining hours of narration.
        let drop_count = self.context_index.saturating_sub(32);
        self.context_tracks.drain(..drop_count);
        self.context_index -= drop_count;
        self.context_tracks.extend(tracks);
    }

    /// Appends an autoplay continuation, skipping tracks already seen in this
    /// context/continuation. Returns the number of newly added tracks.
    pub fn append_autoplay(&mut self, tracks: Vec<Track>) -> usize {
        let mut added = 0;
        for t in tracks {
            if t.uri.is_empty() || self.is_blocked(&t) || !self.seen_uris.insert(t.uri.clone()) {
                continue;
            }
            let rank = self.autoplay_origin_seq;
            self.autoplay_origin_seq = self.autoplay_origin_seq.wrapping_add(1);
            self.autoplay_origin.insert(t.uri.clone(), rank);
            self.autoplay_tracks.push(t);
            added += 1;
        }
        added
    }

    /// Track immediately preceding the unplayed autoplay tail, so Balanced can
    /// avoid immediately repeating its artist when reordering Similar songs.
    fn autoplay_anchor(&self) -> Option<&Track> {
        let len = self.context_tracks.len();
        let last_context = if self.smart_active() {
            self.smart_order
                .iter()
                .skip(self.smart_pos + 1)
                .rev()
                .find_map(|&slot| match slot {
                    SmartSlot::Context(i) => self
                        .context_tracks
                        .get(i)
                        .filter(|t| t.is_playable() && !self.is_blocked(t)),
                    SmartSlot::Smart(i) => self
                        .smart_tracks
                        .get(i)
                        .filter(|t| t.is_playable() && !self.is_blocked(t)),
                })
        } else if self.shuffle && self.shuffle_order.len() == len {
            self.shuffle_order
                .iter()
                .skip(self.shuffle_pos + 1)
                .rev()
                .find_map(|&i| {
                    self.context_tracks
                        .get(i)
                        .filter(|t| t.is_playable() && !self.is_blocked(t))
                })
        } else {
            self.context_tracks
                .iter()
                .skip(self.context_index + 1)
                .rev()
                .find(|t| t.is_playable() && !self.is_blocked(t))
        };
        last_context
            .or_else(|| self.up_next.iter().rev().find(|t| t.is_playable() && !self.is_blocked(t)))
            .or_else(|| self.current_ref())
    }

    fn autoplay_tail_start(&self) -> usize {
        self.autoplay_current
            .map_or(self.autoplay_next, |c| self.autoplay_next.max(c + 1))
            .min(self.autoplay_tracks.len())
    }

    /// Reorder only the unplayed autoplay tail ("Similar songs") according to
    /// the active shuffle style without disturbing already-played items.
    pub(crate) fn reorder_autoplay(&mut self) {
        let start = self.autoplay_tail_start();
        if !self.shuffle || start.saturating_add(1) >= self.autoplay_tracks.len() {
            return;
        }
        let anchor = self.autoplay_anchor().cloned().unwrap_or_default();
        let tail_len = self.autoplay_tracks.len() - start;
        let mut scratch = Vec::with_capacity(tail_len + 1);
        scratch.push(anchor);
        scratch.extend(self.autoplay_tracks.drain(start..));
        let mut order: Vec<usize> = (0..scratch.len()).collect();
        self.listening.reorder(&scratch, &mut order);
        let mut slots: Vec<Option<Track>> = scratch.into_iter().map(Some).collect();
        for &idx in &order[1..] {
            if let Some(track) = slots[idx].take() {
                self.autoplay_tracks.push(track);
            }
        }
    }

    /// Restore the unplayed autoplay tail to its arrival order when shuffle is
    /// turned off, without re-adding already-played items.
    pub(crate) fn restore_autoplay_order(&mut self) {
        let start = self.autoplay_tail_start();
        if start.saturating_add(1) >= self.autoplay_tracks.len() {
            return;
        }
        let origin = &self.autoplay_origin;
        self.autoplay_tracks[start..]
            .sort_by_key(|t| origin.get(&t.uri).copied().unwrap_or(usize::MAX));
    }

    pub(crate) fn reset_shuffle(&mut self, first: usize) {
        self.shuffle_pos = 0;
        self.shuffle_order.clear();
        let len = self.context_tracks.len();
        if self.shuffle && len > 0 {
            self.shuffle_order.extend(0..len);
            self.shuffle_order.swap(0, first.min(len - 1));
            self.listening.reorder(&self.context_tracks, &mut self.shuffle_order);
        }
    }

    pub(crate) fn smart_active(&self) -> bool {
        self.shuffle && self.listening.mode == ShuffleMode::Smart && !self.smart_order.is_empty()
    }

    pub(crate) fn needs_smart_tracks(&self) -> bool {
        if !self.shuffle
            || self.listening.mode != ShuffleMode::Smart
            || self.before_dj.is_some()
            || self.context_tracks.is_empty()
            || (self.context_uri.is_empty() && self.context_tracks.len() <= 1)
        {
            return false;
        }
        if self.smart_tracks.is_empty() {
            return true;
        }
        let tail = self.smart_order.iter().skip(self.smart_pos + 1);
        let mut has_smart = false;
        let mut ctx_left = 0usize;
        for slot in tail {
            match slot {
                SmartSlot::Smart(_) => has_smart = true,
                SmartSlot::Context(_) => ctx_left += 1,
            }
        }
        !has_smart && ctx_left >= 3
    }

    pub(crate) fn apply_smart_tracks(&mut self, tracks: Vec<Track>) -> usize {
        let mut added = 0;
        for t in tracks {
            if t.uri.is_empty()
                || !t.is_playable()
                || self.is_blocked(&t)
                || !self.seen_uris.insert(t.uri.clone())
            {
                continue;
            }
            self.smart_tracks.push(t);
            added += 1;
        }
        if self.shuffle && self.listening.mode == ShuffleMode::Smart && !self.smart_tracks.is_empty() {
            self.rebuild_smart_order();
        }
        added
    }

    pub(crate) fn rebuild_smart_order(&mut self) {
        if !self.shuffle
            || self.listening.mode != ShuffleMode::Smart
            || self.smart_tracks.is_empty()
            || self.context_tracks.is_empty()
        {
            return;
        }
        if self.shuffle_order.len() != self.context_tracks.len() {
            self.reset_shuffle(self.context_index);
        }
        if !self.smart_order.is_empty() && self.smart_pos < self.smart_order.len() {
            self.smart_order.truncate(self.smart_pos + 1);
        } else {
            let current = self
                .smart_current
                .map(SmartSlot::Smart)
                .unwrap_or(SmartSlot::Context(self.context_index));
            self.smart_order = vec![current];
            self.smart_pos = 0;
        }
        let mut used_ctx = HashSet::new();
        let mut used_smart = HashSet::new();
        for &slot in &self.smart_order {
            match slot {
                SmartSlot::Context(i) => {
                    used_ctx.insert(i);
                }
                SmartSlot::Smart(i) => {
                    used_smart.insert(i);
                }
            }
        }
        let remaining_ctx: Vec<usize> = self
            .shuffle_order
            .iter()
            .skip(self.shuffle_pos + 1)
            .copied()
            .filter(|i| *i < self.context_tracks.len() && !used_ctx.contains(i))
            .collect();
        let unused_smart: Vec<usize> = (0..self.smart_tracks.len())
            .filter(|i| {
                !used_smart.contains(i)
                    && !self.smart_played.contains(i)
                    && !self.smart_removed.contains(i)
                    && self
                        .smart_tracks
                        .get(*i)
                        .is_some_and(|t| t.is_playable() && !self.is_blocked(t))
            })
            .collect();
        if remaining_ctx.is_empty() {
            for s_idx in unused_smart.into_iter().take(3) {
                self.smart_order.push(SmartSlot::Smart(s_idx));
            }
            return;
        }
        let target_smart = ((remaining_ctx.len() + 2) / 3)
            .max(1)
            .min(unused_smart.len());
        let first_gap = if remaining_ctx.len() == 1 { 1 } else { 2 };
        let mut ctx_since = 0usize;
        let mut smart_i = 0usize;
        for c_idx in remaining_ctx {
            self.smart_order.push(SmartSlot::Context(c_idx));
            ctx_since += 1;
            let gap = if smart_i == 0 { first_gap } else { 3 };
            if smart_i < target_smart && ctx_since >= gap {
                self.smart_order.push(SmartSlot::Smart(unused_smart[smart_i]));
                smart_i += 1;
                ctx_since = 0;
            }
        }
        while smart_i < target_smart {
            self.smart_order.push(SmartSlot::Smart(unused_smart[smart_i]));
            smart_i += 1;
        }
    }

    pub fn remove_smart_upcoming(&mut self, s_idx: usize) -> bool {
        if self.smart_current == Some(s_idx) {
            return false;
        }
        let pos = self
            .smart_order
            .iter()
            .enumerate()
            .skip(self.smart_pos + 1)
            .find(|(_, slot)| **slot == SmartSlot::Smart(s_idx))
            .map(|(p, _)| p)
            .or_else(|| {
                self.smart_order
                    .iter()
                    .position(|slot| *slot == SmartSlot::Smart(s_idx))
            });
        let Some(pos) = pos else {
            return false;
        };
        self.smart_order.remove(pos);
        self.smart_removed.insert(s_idx);
        if pos < self.smart_pos {
            self.smart_pos -= 1;
        }
        self.smart_pos = self.smart_pos.min(self.smart_order.len().saturating_sub(1));
        true
    }

    /// Reorder only the unplayed tail. Include the current context song as the
    /// fixed first element so Balanced can avoid immediately repeating its artist.
    pub(crate) fn reorder_active(&mut self) {
        if !self.shuffle { return; }
        if self.shuffle_order.len() != self.context_tracks.len() {
            self.reset_shuffle(self.context_index);
        } else if self.shuffle_pos < self.shuffle_order.len() {
            self.listening.reorder(&self.context_tracks, &mut self.shuffle_order[self.shuffle_pos..]);
        }
        if self.listening.mode == ShuffleMode::Smart && !self.smart_tracks.is_empty() {
            self.rebuild_smart_order();
        }
        self.reorder_autoplay();
    }

    pub(crate) fn set_shuffle_mode(&mut self, mode: ShuffleMode) {
        self.listening.mode = mode;
        if mode != ShuffleMode::Smart {
            self.smart_order.clear();
            self.smart_pos = 0;
            self.smart_current = None;
        }
        self.reorder_active();
    }

    pub(crate) fn current_ref(&self) -> Option<&Track> {
        self.autoplay_current
            .and_then(|i| self.autoplay_tracks.get(i))
            .or_else(|| self.smart_current.and_then(|i| self.smart_tracks.get(i)))
            .or_else(|| self.context_tracks.get(self.context_index))
    }

    pub fn current_track(&self) -> Option<Track> {
        self.current_ref().cloned()
    }

    pub fn set_shuffle(&mut self, on: bool) {
        self.listening.remember_shuffle(&self.context_uri, on);
        if self.shuffle == on {
            return;
        }
        self.shuffle = on;
        self.reset_shuffle(self.context_index);
        if !on {
            self.smart_order.clear();
            self.smart_pos = 0;
            self.smart_current = None;
            self.restore_autoplay_order();
        } else {
            if self.listening.mode == ShuffleMode::Smart && !self.smart_tracks.is_empty() {
                self.rebuild_smart_order();
            }
            self.reorder_autoplay();
        }
    }

    pub fn toggle_shuffle(&mut self) {
        self.set_shuffle(!self.shuffle);
    }

    pub fn cycle_repeat(&mut self) -> RepeatMode {
        self.repeat = match self.repeat {
            RepeatMode::Off => RepeatMode::Context,
            RepeatMode::Context => RepeatMode::Track,
            RepeatMode::Track => RepeatMode::Off,
        };
        self.repeat
    }

    pub(crate) fn next_context_index(&mut self, _auto: bool) -> Option<usize> {
        let len = self.context_tracks.len();
        if len == 0 {
            return None;
        }
        if self.shuffle {
            if self.shuffle_order.len() != len {
                self.reset_shuffle(self.context_index.min(len - 1));
            }
            let mut n = self.shuffle_pos + 1;
            while n < self.shuffle_order.len() {
                let idx = self.shuffle_order[n];
                if idx < len {
                    self.shuffle_pos = n;
                    return Some(idx);
                }
                n += 1;
            }
            if self.repeat == RepeatMode::Context {
                let start = (time_seed(2) as usize) % len;
                self.reset_shuffle(start);
                return Some(start);
            }
            None
        } else {
            let n = self.context_index + 1;
            if n < len {
                Some(n)
            } else if self.repeat == RepeatMode::Context {
                Some(0)
            } else {
                None
            }
        }
    }

    /// Returns the next playable track, taking the user queue first.
    pub fn next_track(&mut self, auto: bool) -> Option<Track> {
        while !self.up_next.is_empty() {
            let track = self.up_next.remove(0);
            if track.is_playable() && !self.is_blocked(&track) {
                self.listening.manual = true;
                return Some(track);
            }
        }
        if self.smart_active() {
            for pos in (self.smart_pos + 1)..self.smart_order.len() {
                match self.smart_order[pos] {
                    SmartSlot::Context(idx) => {
                        if let Some(track) = self.context_tracks.get(idx) {
                            if track.is_playable()
                                && !self.is_blocked(track)
                                && !(self.skip_dj_speech && track.narration.is_some())
                            {
                                self.smart_pos = pos;
                                self.smart_current = None;
                                self.autoplay_current = None;
                                self.context_index = idx;
                                if let Some(sp) = self.shuffle_order.iter().position(|&i| i == idx) {
                                    self.shuffle_pos = sp;
                                }
                                self.listening.manual = false;
                                return Some(track.clone());
                            }
                        }
                    }
                    SmartSlot::Smart(s_idx) => {
                        if let Some(track) = self.smart_tracks.get(s_idx) {
                            if track.is_playable() && !self.is_blocked(track) {
                                self.smart_pos = pos;
                                self.smart_current = Some(s_idx);
                                self.smart_played.insert(s_idx);
                                self.autoplay_current = None;
                                self.listening.manual = false;
                                return Some(track.clone());
                            }
                        }
                    }
                }
            }
            if self.repeat == RepeatMode::Context && !self.context_tracks.is_empty() {
                let len = self.context_tracks.len();
                let start = (time_seed(2) as usize) % len;
                self.reset_shuffle(start);
                self.context_index = start;
                self.smart_current = None;
                self.smart_played.clear();
                self.autoplay_current = None;
                self.smart_order.clear();
                self.smart_pos = 0;
                self.rebuild_smart_order();
                self.listening.manual = false;
                if let Some(track) = self.context_tracks.get(start) {
                    if track.is_playable() && !self.is_blocked(track) {
                        return Some(track.clone());
                    }
                }
                return self.next_track(auto);
            }
            while self.autoplay_next < self.autoplay_tracks.len() {
                let idx = self.autoplay_next;
                self.autoplay_next += 1;
                if let Some(track) = self.autoplay_tracks.get(idx).cloned() {
                    if track.is_playable() && !self.is_blocked(&track) {
                        self.smart_current = None;
                        self.autoplay_current = Some(idx);
                        self.listening.manual = false;
                        return Some(track);
                    }
                }
            }
            return None;
        }
        let len = self.context_tracks.len();
        for _ in 0..len.max(1) {
            let Some(idx) = self.next_context_index(auto) else {
                break;
            };
            self.context_index = idx;
            if let Some(track) = self.context_tracks.get(idx) {
                if track.is_playable()
                    && !self.is_blocked(track)
                    && !(self.skip_dj_speech && track.narration.is_some())
                {
                    self.autoplay_current = None;
                    self.listening.manual = false;
                    return Some(track.clone());
                }
            }
        }
        while self.autoplay_next < self.autoplay_tracks.len() {
            let idx = self.autoplay_next;
            self.autoplay_next += 1;
            if let Some(track) = self.autoplay_tracks.get(idx).cloned() {
                if track.is_playable() && !self.is_blocked(&track) {
                    self.autoplay_current = Some(idx);
                    self.listening.manual = false;
                    return Some(track);
                }
            }
        }
        None
    }

    /// What `next_track` is about to return. `None` also when that is up to chance, as when a
    /// shuffled context starts over.
    pub(crate) fn peek_next(&self) -> Option<&Track> {
        let plays = |t: &&Track| t.is_playable() && !self.is_blocked(t);
        if let Some(track) = self.up_next.iter().find(plays) {
            return Some(track);
        }
        let len = self.context_tracks.len();
        let wraps = self.repeat == RepeatMode::Context;
        if self.smart_active() {
            let next = self.smart_order.iter().skip(self.smart_pos + 1).find_map(|&slot| match slot {
                SmartSlot::Context(i) => self
                    .context_tracks
                    .get(i)
                    .filter(plays)
                    .filter(|t| !(self.skip_dj_speech && t.narration.is_some())),
                SmartSlot::Smart(i) => self.smart_tracks.get(i).filter(plays),
            });
            if next.is_none() && wraps {
                return None;
            }
            return next.or_else(|| self.autoplay_tracks.iter().skip(self.autoplay_next).find(plays));
        }
        let song = |i: usize| {
            self.context_tracks.get(i).filter(plays).filter(|t| !(self.skip_dj_speech && t.narration.is_some()))
        };
        let next = if self.shuffle {
            let next = self.shuffle_order.iter().skip(self.shuffle_pos + 1).find_map(|&i| song(i));
            if next.is_none() && wraps || self.shuffle_order.len() != len {
                return None;
            }
            next
        } else {
            let again = if wraps { 0..len.min(self.context_index + 1) } else { 0..0 };
            (self.context_index + 1..len).chain(again).find_map(song)
        };
        next.or_else(|| self.autoplay_tracks.iter().skip(self.autoplay_next).find(plays))
    }

    /// The song `current` is to be blended into, and how.
    pub(crate) fn next_blend(&self, current: &Track) -> Option<(&Track, Blend)> {
        if !self.auto_advance || self.repeat == RepeatMode::Track
            || self.blends.is_empty() || self.context_uri != self.mix_context {
            return None;
        }
        let next = self.peek_next().filter(|t| t.narration.is_none())?;
        let blend = self.blends.get(&(current.uri.clone(), next.uri.clone()))?;
        Some((next, *blend))
    }

    /// How `current` goes over into what follows it, with or without a mix made for the pair.
    pub(crate) fn next_transition(&self, current: &Track) -> Option<(&Track, Blend)> {
        if let Some(mix) = self.next_blend(current) {
            return Some(mix);
        }
        if !self.auto_advance || self.repeat == RepeatMode::Track || current.narration.is_some() {
            return None;
        }
        let next = self.peek_next().filter(|t| t.narration.is_none())?;
        if current.duration_ms == 0 {
            return None;
        }
        // Nobody wants speech faded into a song, and a jingle needs most of itself.
        let speech = [current, next].iter().any(|t| t.uri.starts_with("spotify:episode:"));
        let room = if next.duration_ms == 0 { current.duration_ms } else { current.duration_ms.min(next.duration_ms) };
        let length = self.crossfade_ms.min(room / 3);
        if length >= 500 && !speech && !self.preserve_album_transition(current, next) {
            let leave_ms = current.duration_ms - length;
            return Some((next, Blend { leave_ms, length_ms: length, speed: 1., ..Default::default() }));
        }
        self.gapless.then(|| (next, Blend::gapless(current.duration_ms)))
    }

    /// Advances to a song that already plays. The queue may have changed since it was chosen.
    pub(crate) fn advance_to(&mut self, uri: &str) {
        if self.peek_next().is_some_and(|t| t.uri == uri) {
            self.next_track(true);
        } else {
            let source = self.upcoming_refs().find(|(_, track)| track.uri == uri).map(|(s, _)| s);
            if let Some(source) = source { self.select_source(source); }
        }
    }

    /// Returns the previous track (caller handles >3s restart behavior itself).
    pub fn previous_track(&mut self) -> Option<Track> {
        if let Some(track) = self.previous_played() {
            return Some(track);
        }
        self.listening.manual = false;
        let len = self.context_tracks.len();
        if len == 0 {
            return None;
        }
        if let Some(mut cur) = self.autoplay_current {
            while cur > 0 {
                cur -= 1;
                if let Some(t) = self.autoplay_tracks.get(cur) {
                    if t.is_playable() && !self.is_blocked(t) {
                        self.autoplay_current = Some(cur);
                        self.autoplay_next = cur + 1;
                        return Some(t.clone());
                    }
                }
            }
            self.autoplay_current = None;
            self.autoplay_next = 0;
            if let Some(t) = self.context_tracks.get(self.context_index) {
                if t.is_playable() && !self.is_blocked(t) {
                    return Some(t.clone());
                }
            }
        }
        if self.smart_active() {
            let leaving = self.smart_current;
            while self.smart_pos > 0 {
                self.smart_pos -= 1;
                match self.smart_order[self.smart_pos] {
                    SmartSlot::Context(idx) => {
                        if let Some(t) = self.context_tracks.get(idx) {
                            if t.is_playable() && !self.is_blocked(t) {
                                if let Some(left) = leaving {
                                    self.smart_played.remove(&left);
                                }
                                self.smart_current = None;
                                self.context_index = idx;
                                if let Some(sp) = self.shuffle_order.iter().position(|&i| i == idx) {
                                    self.shuffle_pos = sp;
                                }
                                return Some(t.clone());
                            }
                        }
                    }
                    SmartSlot::Smart(s_idx) => {
                        if let Some(t) = self.smart_tracks.get(s_idx) {
                            if t.is_playable() && !self.is_blocked(t) {
                                if let Some(left) = leaving.filter(|&l| l != s_idx) {
                                    self.smart_played.remove(&left);
                                }
                                self.smart_current = Some(s_idx);
                                return Some(t.clone());
                            }
                        }
                    }
                }
            }
            return None;
        }
        if self.shuffle {
            if self.shuffle_order.len() != len {
                self.reset_shuffle(self.context_index.min(len - 1));
                return None;
            }
            while self.shuffle_pos > 0 {
                self.shuffle_pos -= 1;
                let idx = self.shuffle_order[self.shuffle_pos];
                if let Some(t) = self.context_tracks.get(idx) {
                    if t.is_playable() && !self.is_blocked(t) {
                        self.context_index = idx;
                        return Some(t.clone());
                    }
                }
            }
            None
        } else if self.skip_dj_speech && self.before_dj.is_some() {
            let idx = (0..self.context_index).rev().find(|i| {
                let t = &self.context_tracks[*i];
                t.narration.is_none() && !self.is_blocked(t)
            })?;
            self.context_index = idx;
            self.context_tracks.get(idx).cloned()
        } else {
            if self.context_index > 0 {
                for idx in (0..self.context_index).rev() {
                    if let Some(t) = self.context_tracks.get(idx) {
                        if t.is_playable() && !self.is_blocked(t) {
                            self.context_index = idx;
                            return Some(t.clone());
                        }
                    }
                }
            }
            if self.repeat == RepeatMode::Context {
                for idx in (0..len).rev() {
                    if let Some(t) = self.context_tracks.get(idx) {
                        if t.is_playable() && !self.is_blocked(t) {
                            self.context_index = idx;
                            return Some(t.clone());
                        }
                    }
                }
            }
            None
        }
    }

    pub fn play_context_index(&mut self, idx: usize) -> Option<Track> {
        self.listening.manual = false;
        let track = self.context_tracks.get(idx)?.clone();
        self.context_index = idx;
        self.smart_current = None;
        self.autoplay_current = None;
        if self.shuffle {
            if self.shuffle_order.len() == self.context_tracks.len() {
                if let Some(pos) = self.shuffle_order.iter().position(|&i| i == idx) {
                    if pos > self.shuffle_pos {
                        self.shuffle_pos = pos;
                    } else if pos < self.shuffle_pos {
                        let chosen = self.shuffle_order.remove(pos);
                        self.shuffle_order.insert(self.shuffle_pos, chosen);
                    }
                    if self.smart_active() {
                        if let Some(spos) = self
                            .smart_order
                            .iter()
                            .position(|&s| s == SmartSlot::Context(idx))
                        {
                            if spos > self.smart_pos {
                                self.smart_pos = spos;
                            } else if spos < self.smart_pos {
                                let chosen = self.smart_order.remove(spos);
                                self.smart_order.insert(self.smart_pos, chosen);
                            }
                        }
                    }
                    return Some(track);
                }
            }
            self.reset_shuffle(idx);
            if self.listening.mode == ShuffleMode::Smart && !self.smart_tracks.is_empty() {
                self.smart_order.clear();
                self.smart_pos = 0;
                self.rebuild_smart_order();
            }
        }
        Some(track)
    }

    pub fn add_to_queue(&mut self, track: Track) {
        self.up_next.push(track);
    }

    pub fn play_next(&mut self, track: Track) {
        self.up_next.insert(0, track);
    }

    /// Upcoming list: user queue first, then context order (respecting shuffle
    /// and repeat-context wrapping).
    pub fn upcoming(&self, limit: usize) -> Vec<UpcomingItem> {
        self.upcoming_refs().take(limit)
            .map(|(source, track)| UpcomingItem { source, track: track.clone() })
            .collect()
    }

    /// Inspect the upcoming order without copying track metadata. Only the
    /// bounded UI snapshot and the selected song need owned copies.
    pub(crate) fn upcoming_refs(&self) -> impl Iterator<Item = (UpcomingSource, &Track)> {
        let manual = self.up_next.iter().enumerate().map(|(i, t)| (UpcomingSource::UserQueue(i), t));
        let len = self.context_tracks.len();
        let smart_on = self.smart_active();
        let smart_len = self.smart_order.len();
        let smart_start = self.smart_pos + 1;
        let smart_wrap = if smart_on && self.repeat == RepeatMode::Context {
            smart_start.min(smart_len)
        } else {
            0
        };
        let smart = smart_on
            .then(|| {
                (smart_start..smart_len).chain(0..smart_wrap).filter_map(move |pos| {
                    match self.smart_order[pos] {
                        SmartSlot::Context(index) => {
                            let track = self.context_tracks.get(index)?;
                            if self.skip_dj_speech && track.narration.is_some() { return None; }
                            Some((UpcomingSource::Context(index), track))
                        }
                        SmartSlot::Smart(index) => {
                            let track = self.smart_tracks.get(index)?;
                            Some((UpcomingSource::SmartShuffle(index), track))
                        }
                    }
                })
            })
            .into_iter()
            .flatten();
        let shuffled = self.shuffle && self.shuffle_order.len() == len;
        let start = if shuffled { self.shuffle_pos } else { self.context_index } + 1;
        let wrap = match (self.repeat, shuffled) {
            (RepeatMode::Context, true) => start.min(len),
            (RepeatMode::Context, false) => start.min(len),
            _ => 0,
        };
        let context = (!smart_on)
            .then(|| {
                (start..len).chain(0..wrap).filter_map(move |pos| {
                    let index = if shuffled { self.shuffle_order[pos] } else { pos };
                    let track = self.context_tracks.get(index)?;
                    if self.skip_dj_speech && track.narration.is_some() { return None; }
                    Some((UpcomingSource::Context(index), track))
                })
            })
            .into_iter()
            .flatten();
        let tail = if len > 0 && self.repeat != RepeatMode::Context { self.autoplay_tracks.len() } else { 0 };
        let autoplay = (self.autoplay_next..tail).map(|i| (UpcomingSource::Autoplay(i), &self.autoplay_tracks[i]));
        manual.chain(smart).chain(context).chain(autoplay).filter(|(_, t)| !self.is_blocked(t))
    }

    /// Reorders an item inside the current upcoming snapshot. Tracks can move
    /// within the user queue, the context order or the autoplay tail.
    pub fn move_upcoming(&mut self, from: usize, to: usize) -> bool {
        if from == to {
            return false;
        }
        let source = |i| self.upcoming_refs().nth(i).map(|(s, _)| s);
        let (Some(a), Some(b)) = (source(from), source(to)) else {
            return false;
        };
        match (a, b) {
            (UpcomingSource::UserQueue(fi), UpcomingSource::UserQueue(ti)) => {
                if fi >= self.up_next.len() || ti >= self.up_next.len() {
                    return false;
                }
                let track = self.up_next.remove(fi);
                self.up_next.insert(ti, track);
                true
            }
            (a, b)
                if self.smart_active()
                    && matches!(a, UpcomingSource::Context(_) | UpcomingSource::SmartShuffle(_))
                    && matches!(b, UpcomingSource::Context(_) | UpcomingSource::SmartShuffle(_)) =>
            {
                let to_slot = |s| match s {
                    UpcomingSource::Context(i) => SmartSlot::Context(i),
                    UpcomingSource::SmartShuffle(i) => SmartSlot::Smart(i),
                    _ => unreachable!(),
                };
                let (fs, ts) = (to_slot(a), to_slot(b));
                if fs == ts {
                    return false;
                }
                let Some(fp) = self.smart_order.iter().position(|x| *x == fs) else {
                    return false;
                };
                let Some(tp) = self.smart_order.iter().position(|x| *x == ts) else {
                    return false;
                };
                if fp <= self.smart_pos || tp <= self.smart_pos {
                    return false;
                }
                let slot = self.smart_order.remove(fp);
                self.smart_order.insert(tp, slot);
                true
            }
            (UpcomingSource::Context(fi), UpcomingSource::Context(ti)) => {
                if fi == ti {
                    return false;
                }
                if self.shuffle {
                    let Some(fp) = self.shuffle_order.iter().position(|x| *x == fi) else {
                        return false;
                    };
                    let Some(tp) = self.shuffle_order.iter().position(|x| *x == ti) else {
                        return false;
                    };
                    if fp <= self.shuffle_pos || tp <= self.shuffle_pos {
                        return false;
                    }
                    let idx = self.shuffle_order.remove(fp);
                    self.shuffle_order.insert(tp, idx);
                    true
                } else {
                    if fi >= self.context_tracks.len()
                        || ti >= self.context_tracks.len()
                        || fi == self.context_index
                        || ti == self.context_index
                    {
                        return false;
                    }
                    let current = self.context_index;
                    let track = self.context_tracks.remove(fi);
                    self.context_tracks.insert(ti, track);
                    let mut c = current;
                    if fi < c {
                        c -= 1;
                    }
                    if ti <= c {
                        c += 1;
                    }
                    self.context_index = c.min(self.context_tracks.len().saturating_sub(1));
                    true
                }
            }
            (UpcomingSource::Autoplay(fi), UpcomingSource::Autoplay(ti)) => {
                if fi >= self.autoplay_tracks.len()
                    || ti >= self.autoplay_tracks.len()
                    || fi == ti
                    || self.autoplay_current == Some(fi)
                    || self.autoplay_current == Some(ti)
                {
                    return false;
                }
                let track = self.autoplay_tracks.remove(fi);
                self.autoplay_tracks.insert(ti, track);
                if let Some(cur) = self.autoplay_current {
                    let mut c = cur;
                    if fi < c {
                        c -= 1;
                    }
                    if ti <= c {
                        c += 1;
                    }
                    self.autoplay_current = Some(c);
                }
                true
            }
            _ => false,
        }
    }

    /// Selects an item from the current upcoming snapshot by index.
    pub fn select_upcoming(&mut self, upcoming_index: usize) -> Option<Track> {
        let (source, _) = self.upcoming_refs().nth(upcoming_index)?;
        self.select_source(source)
    }

    /// Removes one upcoming context track without disturbing the current track.
    pub fn remove_context_upcoming(&mut self, index: usize) -> bool {
        if index >= self.context_tracks.len()
            || (self.autoplay_current.is_none() && self.smart_current.is_none() && index == self.context_index)
        {
            return false;
        }
        self.context_tracks.remove(index);
        if index < self.context_index {
            self.context_index -= 1;
        }
        if !self.shuffle_order.is_empty() {
            if let Some(pos) = self.shuffle_order.iter().position(|&i| i == index) {
                self.shuffle_order.remove(pos);
                if pos < self.shuffle_pos {
                    self.shuffle_pos -= 1;
                }
            }
            for i in &mut self.shuffle_order {
                if *i > index {
                    *i -= 1;
                }
            }
            if !self.shuffle_order.is_empty() {
                self.shuffle_pos = self.shuffle_pos.min(self.shuffle_order.len() - 1);
            } else {
                self.shuffle_pos = 0;
            }
        }
        if !self.smart_order.is_empty() {
            if let Some(pos) = self
                .smart_order
                .iter()
                .position(|&s| s == SmartSlot::Context(index))
            {
                self.smart_order.remove(pos);
                if pos < self.smart_pos {
                    self.smart_pos -= 1;
                }
            }
            for slot in &mut self.smart_order {
                if let SmartSlot::Context(i) = slot {
                    if *i > index {
                        *i -= 1;
                    }
                }
            }
            self.smart_pos = self.smart_pos.min(self.smart_order.len().saturating_sub(1));
        }
        true
    }

    /// Removes all upcoming context tracks, leaving only the current track in the context.
    pub fn clear_context_upcoming(&mut self) -> bool {
        if (self.context_tracks.len() <= 1 && self.smart_order.is_empty())
            || self.context_index >= self.context_tracks.len()
        {
            return false;
        }
        if self.context_tracks.len() > 1 {
            let current = self.context_tracks.swap_remove(self.context_index);
            self.context_tracks.clear();
            self.context_tracks.push(current);
            self.context_index = 0;
            self.reset_shuffle(0);
        }
        self.smart_order.clear();
        self.smart_pos = 0;
        self.smart_current = None;
        true
    }

    /// Removes one upcoming autoplay track without disturbing a currently playing autoplay track.
    pub fn remove_autoplay(&mut self, index: usize) -> bool {
        if index >= self.autoplay_tracks.len() || self.autoplay_current == Some(index) {
            return false;
        }
        self.autoplay_tracks.remove(index);
        if index < self.autoplay_next {
            self.autoplay_next -= 1;
        }
        if let Some(cur) = self.autoplay_current.as_mut() {
            if index < *cur {
                *cur -= 1;
            }
        }
        true
    }

    /// Clears all upcoming autoplay tracks beyond the current playback position.
    pub fn clear_autoplay(&mut self) -> bool {
        if self.autoplay_next >= self.autoplay_tracks.len() {
            return false;
        }
        self.autoplay_tracks.truncate(self.autoplay_next);
        true
    }

    pub(crate) fn select_source(&mut self, source: UpcomingSource) -> Option<Track> {
        match source {
            UpcomingSource::UserQueue(i) => {
                if i < self.up_next.len() {
                    let track = self.up_next.remove(i);
                    self.listening.manual = true;
                    Some(track)
                } else {
                    None
                }
            }
            UpcomingSource::Context(idx) => self.play_context_index(idx),
            UpcomingSource::SmartShuffle(s_idx) => {
                if s_idx >= self.smart_tracks.len() {
                    return None;
                }
                if let Some(pos) = self
                    .smart_order
                    .iter()
                    .position(|&s| s == SmartSlot::Smart(s_idx))
                {
                    self.smart_pos = pos;
                }
                self.smart_current = Some(s_idx);
                self.smart_played.insert(s_idx);
                self.autoplay_current = None;
                self.listening.manual = false;
                self.smart_tracks.get(s_idx).cloned()
            }
            UpcomingSource::Autoplay(idx) => {
                if idx >= self.autoplay_tracks.len() {
                    return None;
                }
                self.autoplay_current = Some(idx);
                self.autoplay_next = idx + 1;
                self.listening.manual = false;
                self.autoplay_tracks.get(idx).cloned()
            }
        }
    }
}

#[cfg(test)]
mod keep_queue_tests {
    use super::*;

    fn track(id: &str) -> Track {
        Track { uri: format!("spotify:track:{id}"), title: id.into(), playable: true, ..Default::default() }
    }

    #[test]
    fn keep_queue_preserves_manually_queued_tracks_across_context_changes() {
        let mut q = QueueModel::new();
        q.set_context("A".into(), "spotify:playlist:a".into(), vec![track("1"), track("2")], 0);
        q.up_next.push(track("queued"));
        q.set_context("B".into(), "spotify:playlist:b".into(), vec![track("3")], 0);
        assert!(q.up_next.is_empty(), "default behavior clears up_next on context change");

        q.keep_queue = true;
        q.up_next.push(track("queued-a"));
        q.up_next.push(track("queued-b"));
        q.set_context("C".into(), "spotify:playlist:c".into(), vec![track("4"), track("5")], 0);
        let uris: Vec<&str> = q.up_next.iter().map(|t| t.uri.as_str()).collect();
        assert_eq!(uris, ["spotify:track:queued-a", "spotify:track:queued-b"]);
    }
}
