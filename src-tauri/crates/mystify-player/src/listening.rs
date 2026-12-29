//! Local playback preferences, listening history, and return points.
use super::*;
use serde::{Deserialize, Serialize};
use std::collections::{BinaryHeap, VecDeque};
use std::path::{Path, PathBuf};

const HISTORY_LIMIT: usize = 200;
const SESSION_LIMIT: usize = 5;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum ShuffleMode {
    #[default]
    Random,
    Balanced,
    Fresh,
    Smart,
}

#[derive(Default)]
pub(super) struct Listening {
    pub(super) mode: ShuffleMode,
    pub(super) manual: bool,
    pub(super) smart_crossfade: bool,
    pub(super) snoozes: HashMap<String, u64>,
    shuffle_by_playlist: HashMap<String, bool>,
    recent: VecDeque<String>,
    history_disabled: bool,
    sessions_disabled: bool,
    played: VecDeque<Played>,
    audible: Option<Played>,
    /// Songs from before a restart, the latest first. Previous goes on with them.
    earlier: VecDeque<Track>,
    /// The song that came back after a restart, until another one plays.
    resumed: Option<String>,
}

struct Played {
    track: Track,
    index: usize,
    manual: bool,
    smart_current: Option<usize>,
    smart_pos: usize,
    autoplay_current: Option<usize>,
    autoplay_next: usize,
}

impl Listening {
    pub(super) fn is_snoozed(&self, uri: &str) -> bool {
        self.snoozes.get(uri).is_some_and(|&until| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs()
                < until
        })
    }

    pub(super) fn begin_context(&mut self, uri: &str, shuffle: &mut bool) {
        self.forget_earlier();
        self.played.clear();
        self.audible = None;
        self.manual = false;
        if uri.starts_with("spotify:album:") {
            *shuffle = false;
        } else if let Some(&saved) = self.shuffle_by_playlist.get(uri) {
            *shuffle = saved;
        }
        self.remember_shuffle(uri, *shuffle);
    }

    pub(super) fn forget_earlier(&mut self) {
        self.earlier.clear();
        self.resumed = None;
    }

    pub(super) fn remember_shuffle(&mut self, uri: &str, shuffle: bool) {
        if uri.starts_with("spotify:playlist:") || uri == catalog::COLLECTION_TRACKS_URI {
            self.shuffle_by_playlist.insert(uri.to_owned(), shuffle);
        }
    }

    pub(super) fn set_recent(&mut self, recent: Vec<String>) -> bool {
        if self.history_disabled {
            return false;
        }
        let mut seen = HashSet::with_capacity(recent.len().min(HISTORY_LIMIT));
        let mut unique = VecDeque::with_capacity(recent.len().min(HISTORY_LIMIT));
        for uri in recent {
            if uri.is_empty() || !seen.insert(uri.clone()) {
                continue;
            }
            unique.push_back(uri);
            if unique.len() >= HISTORY_LIMIT {
                break;
            }
        }
        if unique == self.recent {
            return false;
        }
        self.recent = unique;
        true
    }

    pub(super) fn reorder(&self, tracks: &[Track], order: &mut [usize]) {
        if order.len() < 3 {
            return;
        }
        let seed = time_seed(order[0]);
        shuffle_with_seed(&mut order[1..], seed);
        match self.mode {
            ShuffleMode::Random => {}
            ShuffleMode::Balanced | ShuffleMode::Smart => balance(tracks, order),
            ShuffleMode::Fresh if !self.recent.is_empty() => {
                // Partition in one pass. Most songs in a large library have no
                // recent play and keep their random order without a full sort.
                let mut rank = HashMap::with_capacity(self.recent.len());
                for (i, uri) in self.recent.iter().enumerate() {
                    rank.entry(uri.as_str()).or_insert(HISTORY_LIMIT - i);
                }
                let mut recent = Vec::new();
                let mut dest = 1;
                for i in 1..order.len() {
                    let index = order[i];
                    if let Some(&age) = rank.get(tracks[index].uri.as_str()) {
                        recent.push((age, index));
                    } else {
                        order[dest] = index;
                        dest += 1;
                    }
                }
                recent.sort_by_key(|&(age, _)| age);
                for (slot, (_, index)) in order[dest..].iter_mut().zip(recent) {
                    *slot = index;
                }
            }
            ShuffleMode::Fresh => {}
        }
    }
}

/// Pick from the largest remaining artist group, withholding the last artist
/// for one turn. Groups are built in random order to break equal-size ties.
fn balance(tracks: &[Track], order: &mut [usize]) {
    let mut groups: Vec<Vec<usize>> = Vec::new();
    let mut artists = HashMap::new();
    let mut previous = 0;
    for (position, &i) in order.iter().enumerate() {
        let track = &tracks[i];
        let artist = track
            .artists
            .first()
            .map(|a| a.uri.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(&track.artist_names);
        let group = *artists.entry(artist).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        if position == 0 {
            previous = group;
        } else {
            groups[group].push(i);
        }
    }
    let mut heap = BinaryHeap::new();
    for (i, group) in groups.iter().enumerate() {
        if i != previous {
            heap.push((group.len(), i));
        }
    }
    for slot in &mut order[1..] {
        let group = heap.pop().map(|(_, i)| i).unwrap_or(previous);
        if group != previous && !groups[previous].is_empty() {
            heap.push((groups[previous].len(), previous));
        }
        *slot = groups[group]
            .pop()
            .expect("one artist entry for each track");
        previous = group;
    }
}

impl QueueModel {
    pub(super) fn preserve_album_transition(&self, current: &Track, next: &Track) -> bool {
        if !self.listening.smart_crossfade || self.shuffle {
            return false;
        }
        if self.context_uri.starts_with("spotify:album:")
            && self.from_context()
            && self
                .context_tracks
                .get(self.context_index + 1)
                .is_some_and(|t| t.uri == next.uri)
        {
            return true;
        }
        let (Some(a), Some(b)) = (&current.album, &next.album) else {
            return false;
        };
        !a.uri.is_empty()
            && a.uri == b.uri
            && current.track_number > 0
            && current.disc_number == next.disc_number
            && current.track_number.checked_add(1) == Some(next.track_number)
    }

    pub(super) fn from_context(&self) -> bool {
        !self.listening.manual && self.autoplay_current.is_none() && self.smart_current.is_none()
    }

    /// Only successful output starts and blend handovers belong in Previous.
    pub(super) fn started(&mut self, track: &Track, once: bool) -> bool {
        let history = &mut self.listening;
        if history.resumed.as_ref().is_some_and(|uri| *uri != track.uri) {
            history.resumed = None;
        }
        if !history.history_disabled
            && track.narration.is_none()
            && history.recent.front() != Some(&track.uri)
        {
            if let Some(pos) = history.recent.iter().position(|u| u == &track.uri) {
                history.recent.remove(pos);
            }
            history.recent.push_front(track.uri.clone());
            history.recent.truncate(HISTORY_LIMIT);
        }
        if once {
            return false;
        }
        let next = Played {
            track: track.clone(),
            index: self.context_index,
            manual: history.manual,
            smart_current: self.smart_current,
            smart_pos: self.smart_pos,
            autoplay_current: self.autoplay_current,
            autoplay_next: self.autoplay_next,
        };
        if let Some(previous) = history.audible.replace(next) {
            // A reopen or seek to the same song does not add an extra step.
            if previous.track.uri != track.uri
                || previous.index != self.context_index
                || previous.manual != history.manual
                || previous.smart_current != self.smart_current
                || previous.autoplay_current != self.autoplay_current
            {
                history.played.push_front(previous);
                history.played.truncate(HISTORY_LIMIT);
            }
        }
        self.from_context()
    }

    /// The current song came back after a restart, and `earlier` was played before it.
    pub(super) fn resume_after(&mut self, earlier: Vec<Track>) {
        self.listening.resumed = self.current_track().map(|t| t.uri);
        self.set_earlier(earlier);
    }

    /// Comes too late once another song plays.
    pub(super) fn set_earlier(&mut self, tracks: Vec<Track>) {
        if self.listening.resumed.is_some() {
            self.listening.earlier = tracks.into();
        }
    }

    /// Another device can hand the song back. That is no new start, so Previous still works.
    pub(super) fn take_earlier(&mut self) -> Option<Vec<Track>> {
        self.listening.resumed.take()?;
        Some(std::mem::take(&mut self.listening.earlier).into())
    }

    /// A song that came back goes on from the middle, so its position says nothing about
    /// whether it is to start over.
    pub(super) fn leaves_resumed(&self) -> bool {
        self.listening.resumed.is_some()
            && self.listening.played.is_empty()
            && !self.listening.earlier.is_empty()
    }

    fn previous_earlier(&mut self) -> Option<Track> {
        let leaving = self.listening.audible.as_ref().map(|p| p.track.clone()).or_else(|| self.current_track())?;
        while let Some(track) = self.listening.earlier.pop_front() {
            if track.uri == leaving.uri || !track.is_playable() || self.is_blocked(&track) {
                continue;
            }
            // Next leads back to it, and from there on through its list.
            self.up_next.insert(0, leaving);
            self.listening.audible = None;
            self.listening.resumed = None;
            self.listening.manual = true;
            return Some(track);
        }
        None
    }

    pub(super) fn previous_played(&mut self) -> Option<Track> {
        while let Some(entry) = self.listening.played.pop_front() {
            if self.is_blocked(&entry.track)
                || (self.skip_dj_speech && entry.track.narration.is_some())
            {
                continue;
            }
            let mut leaving_smart = self.smart_current;
            if let Some(leaving) = self.listening.audible.take() {
                leaving_smart = leaving.smart_current.or(leaving_smart);
                if leaving.manual {
                    self.up_next.insert(0, leaving.track);
                }
            }
            if let Some(left) = leaving_smart.filter(|&l| entry.smart_current != Some(l)) {
                self.smart_played.remove(&left);
            }
            self.context_index = entry.index;
            if self.shuffle {
                self.shuffle_pos = self
                    .shuffle_order
                    .iter()
                    .position(|&i| i == entry.index)
                    .unwrap_or(0);
            }
            self.smart_current = entry.smart_current;
            if self.smart_active() {
                self.smart_pos = entry.smart_pos.min(self.smart_order.len().saturating_sub(1));
            }
            self.autoplay_current = entry.autoplay_current;
            self.autoplay_next = entry.autoplay_next;
            self.listening.manual = entry.manual;
            return Some(entry.track);
        }
        self.previous_earlier()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SessionInfo {
    pub label: String,
    pub track: Track,
    pub position_ms: u64,
}

#[derive(Clone, Serialize, Deserialize)]
struct Session {
    info: SessionInfo,
    uri: String,
    tracks: Vec<Track>,
    index: usize,
    shuffle: bool,
    order: Vec<usize>,
    repeat: RepeatMode,
    auto_advance: bool,
    manual: bool,
    up_next: Vec<Track>,
    autoplay: Vec<Track>,
    autoplay_next: usize,
    autoplay_current: Option<usize>,
}

#[derive(Serialize, Deserialize)]
struct Saved<T> {
    sessions: Vec<T>,
    shuffle_by_playlist: HashMap<String, bool>,
}

impl Session {
    fn valid(&self) -> bool {
        let n = self.tracks.len();
        self.index < n
            && self.autoplay_next <= self.autoplay.len()
            && self
                .autoplay_current
                .is_none_or(|i| i < self.autoplay.len())
            && (!self.shuffle
                || (self.order.len() == n
                    && self.order.iter().all(|&i| i < n)
                    && self.order.iter().collect::<HashSet<_>>().len() == n))
    }
}

/// Keep JSON serialization and disk I/O off the playback thread. An ordered
/// writer prevents an old save from racing a subsequent Clear Sessions.
struct Writer {
    sender: Sender<Saved<Arc<Session>>>,
    worker: std::thread::JoinHandle<()>,
}

impl Writer {
    fn new(path: PathBuf) -> Option<Self> {
        let (sender, rx) = mpsc::channel::<Saved<Arc<Session>>>();
        let worker = std::thread::Builder::new()
            .name("session-save".into())
            .spawn(move || {
                while let Ok(mut save) = rx.recv() {
                    for newer in rx.try_iter() {
                        save = newer;
                    }
                    let refs = Saved {
                        shuffle_by_playlist: save.shuffle_by_playlist,
                        sessions: save.sessions.iter().map(Arc::as_ref).collect(),
                    };
                    if let Err(error) = write_file(&path, &refs) {
                        eprintln!("Could not save local playback sessions: {error}");
                    }
                }
            })
            .ok()?;
        Some(Self { sender, worker })
    }
}

fn write_file(path: &Path, saved: &Saved<&Session>) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    let mut output = std::io::BufWriter::new(std::fs::File::create(&tmp)?);
    serde_json::to_writer(&mut output, saved)?;
    std::io::Write::flush(&mut output)?;
    drop(output);
    std::fs::rename(tmp, path)
}

#[derive(Default)]
pub(super) struct Sessions {
    saved: Vec<Arc<Session>>,
    writer: Option<Writer>,
    undo: Option<Undo>,
    pub(super) once: Option<ReturnPoint>,
}

pub(super) struct ReturnPoint {
    /// None when Play Once was started with no existing song.
    track: Option<Track>,
    position_ms: u64,
    paused: bool,
    /// It was interrupted by a clip.
    clip: bool,
}

struct QueueSnapshot {
    up_next: Vec<Track>,
    context_tracks: Vec<Track>,
    context_index: usize,
    shuffle_order: Vec<usize>,
    shuffle_pos: usize,
    smart_tracks: Vec<Track>,
    smart_order: Vec<queue::SmartSlot>,
    smart_pos: usize,
    smart_current: Option<usize>,
    smart_played: HashSet<usize>,
    smart_removed: HashSet<usize>,
    autoplay_tracks: Vec<Track>,
    autoplay_next: usize,
    autoplay_current: Option<usize>,
    autoplay_origin: HashMap<String, usize>,
    autoplay_origin_seq: usize,
}

impl QueueSnapshot {
    fn capture(q: &QueueModel) -> Self {
        Self {
            up_next: q.up_next.clone(),
            context_tracks: q.context_tracks.clone(),
            context_index: q.context_index,
            shuffle_order: q.shuffle_order.clone(),
            shuffle_pos: q.shuffle_pos,
            smart_tracks: q.smart_tracks.clone(),
            smart_order: q.smart_order.clone(),
            smart_pos: q.smart_pos,
            smart_current: q.smart_current,
            smart_played: q.smart_played.clone(),
            smart_removed: q.smart_removed.clone(),
            autoplay_tracks: q.autoplay_tracks.clone(),
            autoplay_next: q.autoplay_next,
            autoplay_current: q.autoplay_current,
            autoplay_origin: q.autoplay_origin.clone(),
            autoplay_origin_seq: q.autoplay_origin_seq,
        }
    }

    fn restore(self, q: &mut QueueModel) {
        q.up_next = self.up_next;
        q.context_tracks = self.context_tracks;
        q.context_index = self.context_index;
        q.shuffle_order = self.shuffle_order;
        q.shuffle_pos = self.shuffle_pos;
        q.smart_tracks = self.smart_tracks;
        q.smart_order = self.smart_order;
        q.smart_pos = self.smart_pos;
        q.smart_current = self.smart_current;
        q.smart_played = self.smart_played;
        q.smart_removed = self.smart_removed;
        q.autoplay_tracks = self.autoplay_tracks;
        q.autoplay_next = self.autoplay_next;
        q.autoplay_current = self.autoplay_current;
        q.autoplay_origin = self.autoplay_origin;
        q.autoplay_origin_seq = self.autoplay_origin_seq;
    }
}

enum Undo {
    Switch(Arc<Session>),
    Removed(usize, Vec<Track>),
    Queue(QueueSnapshot),
}

impl Drop for Sessions {
    fn drop(&mut self) {
        if let Some(writer) = self.writer.take() {
            drop(writer.sender);
            let _ = writer.worker.join();
        }
    }
}

impl Sessions {
    pub(super) fn reset_return_points(&mut self) {
        self.once = None;
        self.undo = None;
    }

    fn info(&self) -> Arc<Vec<SessionInfo>> {
        Arc::new(self.saved.iter().map(|s| s.info.clone()).collect())
    }

    pub(super) fn can_undo(&self) -> bool {
        self.undo.is_some() || self.once.is_some()
    }

    pub(super) fn in_clip(&self) -> bool {
        self.once.as_ref().is_some_and(|point| point.clip)
    }

    pub(super) fn save(&self, queue: &QueueModel) {
        if let Some(writer) = &self.writer {
            let _ = writer.sender.send(Saved {
                sessions: self.saved.clone(),
                shuffle_by_playlist: queue.listening.shuffle_by_playlist.clone(),
            });
        }
    }
}

impl Engine {
    pub(super) fn set_local_history(&mut self, enabled: bool) {
        self.queue.listening.history_disabled = !enabled;
        if !enabled && !self.queue.listening.recent.is_empty() {
            self.queue.listening.recent.clear();
            if self.queue.shuffle && self.queue.listening.mode == ShuffleMode::Fresh {
                self.queue.reorder_active();
                self.sync_queue_state();
                self.publish();
            }
        }
    }

    pub(super) fn set_session_file(&mut self, path: Option<PathBuf>) {
        let once = self.sessions.once.take();
        self.sessions = Sessions::default();
        self.sessions.once = once;
        self.queue.listening.sessions_disabled = path.is_none();
        self.queue.listening.recent.clear();
        self.queue.listening.played.clear();
        self.queue.listening.audible = None;
        self.queue.listening.shuffle_by_playlist.clear();
        if let Some(path) = path {
            if let Ok(file) = std::fs::File::open(&path) {
                if let Ok(store) =
                    serde_json::from_reader::<_, Saved<Session>>(std::io::BufReader::new(file))
                {
                    self.sessions.saved = store
                        .sessions
                        .into_iter()
                        .filter(Session::valid)
                        .take(SESSION_LIMIT)
                        .map(Arc::new)
                        .collect();
                    self.queue.listening.shuffle_by_playlist = store.shuffle_by_playlist;
                }
            }
            self.sessions.writer = Writer::new(path);
        }
        self.state.sessions = self.sessions.info();
        self.sync_queue_state();
        self.publish();
    }

    pub(super) fn clear_sessions(&mut self) {
        self.sessions.saved.clear();
        self.state.sessions = self.sessions.info();
        self.sessions.undo = None;
        self.queue.listening.forget_earlier();
        self.queue.listening.played.clear();
        self.queue.listening.audible = None;
        self.queue.listening.recent.clear();
        self.sessions.save(&self.queue);
        self.sync_queue_state();
        self.publish();
    }

    fn return_point(&self) -> ReturnPoint {
        let track = self
            .pending
            .as_ref()
            .or(self.state.now_playing.as_ref())
            .cloned();
        let position_ms = self.pending_seek.unwrap_or_else(|| {
            if self.pending.is_some() {
                0
            } else {
                self.player
                    .as_ref()
                    .map_or(self.state.position_ms, |p| p.position_ms())
            }
        });
        ReturnPoint {
            track,
            position_ms,
            // A restored context is idle before the user presses Play.
            paused: self.pending.is_none() && !self.state.playing && !self.state.audio_loading,
            clip: false,
        }
    }

    /// `clip` is where a clip begins.
    pub(super) fn play_once(&mut self, track: Track, clip: Option<u64>) -> bool {
        self.sessions.undo = None;
        let point = self.sessions.once.take().unwrap_or_else(|| self.return_point());
        self.sessions.once = Some(ReturnPoint { clip: clip.is_some(), ..point });
        self.pending = Some(track);
        self.pending_seek = clip;
        self.pending_auto = false;
        self.auto_skips = 0;
        self.sync_queue_state();
        true
    }

    pub(super) fn finish_once(&mut self) -> bool {
        let Some(mut point) = self.sessions.once.take() else {
            return false;
        };
        self.auto_skips = 0;
        self.pending_auto = false;
        let Some(mut track) = point.track else {
            self.pending = None;
            self.pending_seek = None;
            self.state.now_playing = None;
            self.state.clip = false;
            self.state.duration_ms = 0;
            self.state.position_ms = 0;
            self.state.playing = false;
            self.state.paused = false;
            self.state.audio_loading = false;
            self.state.ab_repeat.clear();
            self.state.ab_repeat_available = false;
            self.sync_queue_state();
            self.publish();
            return true;
        };
        // The interrupted song may have been snoozed during the detour.
        if self.queue.listening.is_snoozed(&track.uri) {
            if let Some(next) = self.queue.next_track(true) {
                track = next;
                point.position_ms = 0;
            } else {
                point.paused = true;
            }
        }
        self.pending_seek = Some(point.position_ms);
        if point.paused || (self.sleep_at_end && self.player.is_none() && !self.state.audio_loading)
        {
            self.pending = None;
            self.state.playback_generation = self.state.playback_generation.wrapping_add(1);
            self.state.duration_ms = track.duration_ms;
            self.state.now_playing = Some(track);
            self.state.clip = false;
            self.state.from_context = self.queue.from_context();
            self.state.position_ms = point.position_ms;
            self.state.paused = true;
            self.state.audio_loading = false;
            self.state.playing = false;
            self.state.ab_repeat.clear();
            self.state.ab_repeat_available = false;
        } else {
            self.pending = Some(track);
        }
        self.sync_queue_state();
        self.publish();
        true
    }

    /// Called just before replacing the current context. Move its large arrays
    /// into a checkpoint instead of deep-cloning thousands of catalog entries.
    pub(super) fn leave_context(&mut self) {
        self.sessions.undo = None;
        let point = self
            .sessions
            .once
            .take()
            .unwrap_or_else(|| self.return_point());
        let Some(track) = point.track else {
            return;
        };
        let q = &mut self.queue;
        if q.context_tracks.is_empty() || q.before_dj.is_some() || track.narration.is_some() {
            return;
        }
        let entry = Arc::new(Session {
            info: SessionInfo {
                label: q.context_label.clone(),
                track,
                position_ms: point.position_ms,
            },
            uri: q.context_uri.clone(),
            tracks: std::mem::take(&mut q.context_tracks),
            index: q.context_index,
            shuffle: q.shuffle,
            order: std::mem::take(&mut q.shuffle_order),
            repeat: q.repeat,
            auto_advance: q.auto_advance,
            manual: q.listening.manual,
            up_next: std::mem::take(&mut q.up_next),
            autoplay: std::mem::take(&mut q.autoplay_tracks),
            autoplay_next: q.autoplay_next,
            autoplay_current: q.autoplay_current,
        });
        self.sessions.undo = Some(Undo::Switch(entry.clone()));
        if !q.listening.sessions_disabled {
            self.sessions.saved.insert(0, entry);
            self.sessions.saved.truncate(SESSION_LIMIT);
            self.state.sessions = self.sessions.info();
            self.sessions.save(q);
        }
    }

    pub(super) fn resume_session(&mut self, index: usize) -> bool {
        if index >= self.sessions.saved.len() {
            return false;
        }
        let saved = self.sessions.saved.remove(index);
        self.leave_context();
        self.restore_session(saved);
        true
    }

    fn restore_session(&mut self, saved: Arc<Session>) {
        let saved = Arc::unwrap_or_clone(saved);
        let q = &mut self.queue;
        q.replace_context(saved.info.label, saved.uri, saved.tracks, saved.index);
        q.shuffle = saved.shuffle;
        q.shuffle_order = saved.order;
        q.shuffle_pos = q
            .shuffle_order
            .iter()
            .position(|&i| i == q.context_index)
            .unwrap_or(0);
        q.repeat = saved.repeat;
        q.auto_advance = saved.auto_advance;
        q.up_next = saved.up_next;
        q.listening.manual = saved.manual;
        q.autoplay_tracks = saved.autoplay;
        q.autoplay_next = saved.autoplay_next;
        q.autoplay_current = saved.autoplay_current;
        q.autoplay_origin = q
            .autoplay_tracks
            .iter()
            .enumerate()
            .map(|(i, t)| (t.uri.clone(), i))
            .collect();
        q.autoplay_origin_seq = q.autoplay_tracks.len();
        q.seen_uris
            .extend(q.autoplay_tracks.iter().map(|t| t.uri.clone()));
        self.autoplay = None;
        self.autoplay_suppress = None;
        self.smart_shuffle = None;
        self.smart_suppress = None;
        self.pending = Some(saved.info.track);
        self.pending_auto = false;
        self.pending_seek = Some(saved.info.position_ms);
        self.auto_skips = 0;
        self.sessions.save(q);
        self.state.sessions = self.sessions.info();
        self.sync_queue_state();
    }

    pub(super) fn remove_queued(&mut self, index: Option<usize>) {
        let queue = &mut self.queue.up_next;
        let (i, tracks) = match index {
            Some(i) if i < queue.len() => (i, vec![queue.remove(i)]),
            None if !queue.is_empty() => (0, std::mem::take(queue)),
            _ => return,
        };
        self.sessions.undo = Some(Undo::Removed(i, tracks));
        self.sync_queue_state();
        self.publish();
    }

    pub(super) fn remove_upcoming(&mut self, source: UpcomingSource) {
        match source {
            UpcomingSource::UserQueue(i) => self.remove_queued(Some(i)),
            UpcomingSource::Context(i) => {
                let snap = QueueSnapshot::capture(&self.queue);
                if self.queue.remove_context_upcoming(i) {
                    self.sessions.undo = Some(Undo::Queue(snap));
                    self.sync_queue_state();
                    self.publish();
                }
            }
            UpcomingSource::SmartShuffle(i) => {
                let snap = QueueSnapshot::capture(&self.queue);
                if self.queue.remove_smart_upcoming(i) {
                    self.sessions.undo = Some(Undo::Queue(snap));
                    self.sync_queue_state();
                    self.publish();
                }
            }
            UpcomingSource::Autoplay(i) => {
                let snap = QueueSnapshot::capture(&self.queue);
                if self.queue.remove_autoplay(i) {
                    self.sessions.undo = Some(Undo::Queue(snap));
                    self.sync_queue_state();
                    self.publish();
                }
            }
        }
    }

    pub(super) fn clear_context_upcoming(&mut self) {
        let snap = QueueSnapshot::capture(&self.queue);
        if self.queue.clear_context_upcoming() {
            self.sessions.undo = Some(Undo::Queue(snap));
            self.sync_queue_state();
            self.publish();
        }
    }

    pub(super) fn clear_autoplay(&mut self) {
        let snap = QueueSnapshot::capture(&self.queue);
        let cleared = self.queue.clear_autoplay();
        let had_job = self.autoplay.take().is_some();
        if cleared || had_job {
            self.autoplay_suppress = self.autoplay_seed();
            if cleared {
                self.sessions.undo = Some(Undo::Queue(snap));
            }
            self.sync_queue_state();
            self.publish();
        }
    }

    pub(super) fn clear_upcoming(&mut self) {
        let snap = QueueSnapshot::capture(&self.queue);
        let mut changed = !self.queue.up_next.is_empty();
        self.queue.up_next.clear();
        changed |= self.queue.clear_context_upcoming();
        changed |= self.queue.clear_autoplay();
        let had_job = self.autoplay.take().is_some();
        if changed || had_job {
            self.autoplay_suppress = self.autoplay_seed();
            if changed {
                self.sessions.undo = Some(Undo::Queue(snap));
            }
            self.sync_queue_state();
            self.publish();
        }
    }

    pub(super) fn undo(&mut self) -> bool {
        if self.sessions.once.is_some()
            && !matches!(self.sessions.undo, Some(Undo::Removed(..) | Undo::Queue(..)))
        {
            return self.finish_once();
        }
        match self.sessions.undo.take() {
            Some(Undo::Switch(previous)) => {
                self.sessions.saved.retain(|s| !Arc::ptr_eq(s, &previous));
                self.restore_session(previous);
                true
            }
            Some(Undo::Removed(i, tracks)) => {
                let index = i.min(self.queue.up_next.len());
                self.queue.up_next.splice(index..index, tracks);
                self.sync_queue_state();
                self.publish();
                false
            }
            Some(Undo::Queue(snap)) => {
                snap.restore(&mut self.queue);
                self.autoplay_suppress = None;
                self.sync_queue_state();
                self.publish();
                false
            }
            None => false,
        }
    }

    /// Resolve the snoozed URI against the actual selection on the playback
    /// thread. The UI's most recent snapshot may already be one song behind.
    pub(super) fn set_snoozes(&mut self, until: HashMap<String, u64>) -> bool {
        let current = self.pending.as_ref().or(self.state.now_playing.as_ref());
        let was_snoozed = current.is_some_and(|t| self.queue.listening.is_snoozed(&t.uri));
        self.queue.listening.snoozes = until;
        if !was_snoozed
            && (self.state.playing || self.state.audio_loading || self.pending.is_some())
            && current.is_some_and(|t| self.queue.listening.is_snoozed(&t.uri))
        {
            if !self.apply_meta_command(PlayerCommand::Next) {
                self.park_paused(self.state.position_ms);
                self.sync_queue_state();
                self.publish();
            }
            return true;
        }
        self.sync_queue_state();
        self.publish();
        false
    }

    pub(super) fn park_paused(&mut self, position_ms: u64) {
        self.pending = None;
        self.pending_seek = (position_ms < self.state.duration_ms).then_some(position_ms);
        self.transfer_sync = None;
        self.state.position_ms = position_ms;
        self.state.paused = true;
        self.state.playing = false;
        self.state.audio_loading = false;
        self.state.ab_repeat.clear();
        self.state.ab_repeat_available = false;
        self.publish();
    }

    pub(super) fn change_output(&mut self, id: Option<String>, automatic: bool) -> bool {
        if !automatic && self.output == id {
            return false;
        }
        self.output = id;
        if automatic && self.pause_on_disconnect && (self.state.playing || self.state.audio_loading)
        {
            let position = self
                .player
                .as_ref()
                .map_or(self.state.position_ms, |p| p.position_ms());
            self.park_output(position);
            return true;
        }
        let Some(stream) = self.player.take() else {
            return false;
        };
        self.reopening_output = true;
        self.state.position_ms = stream.position_ms();
        self.pending_seek = Some(self.state.position_ms);
        stream.fade_out(Duration::from_millis(120));
        if self.state.playing && !self.state.paused {
            self.pending = self.state.now_playing.clone();
            self.pending_auto = false;
        } else {
            self.state.ab_repeat_available = false;
            self.publish();
        }
        true
    }

    pub(super) fn park_output(&mut self, position_ms: u64) {
        self.reopening_output = true;
        self.player = None;
        self.pending = None;
        self.pending_seek = Some(position_ms);
        self.transfer_sync = None;
        self.state.position_ms = position_ms;
        self.state.paused = true;
        self.state.playing = false;
        self.state.audio_loading = false;
        self.state.ab_repeat_available = false;
        self.state.output_lost_serial = self.state.output_lost_serial.wrapping_add(1);
        self.publish();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::blends::engine;
    use PlayerCommand::*;

    fn track(id: &str) -> Track {
        Track {
            title: id.into(),
            uri: format!("spotify:track:{id}"),
            duration_ms: 60_000,
            artist_names: id[..1].to_string(),
            playable: true,
            ..Default::default()
        }
    }

    fn playlist(id: &str) -> PlayerCommand {
        PlayContext {
            label: id.into(),
            uri: format!("spotify:playlist:{id}"),
            tracks: vec![track("a"), track("b"), track("c")],
            start: 0,
        }
    }

    #[test]
    fn balanced_avoids_artist_runs_and_fresh_uses_local_recency() {
        let tracks = ["a1", "b1", "a2", "b2", "a3"].map(track);
        let mut prefs = Listening {
            mode: ShuffleMode::Balanced,
            ..Default::default()
        };
        let mut order: Vec<_> = (0..tracks.len()).collect();
        prefs.reorder(&tracks, &mut order);
        assert!(order
            .windows(2)
            .all(|pair| tracks[pair[0]].artist_names != tracks[pair[1]].artist_names));
        let mut all = order.clone();
        all.sort();
        assert_eq!(all, [0, 1, 2, 3, 4]);
        prefs.mode = ShuffleMode::Fresh;
        prefs.set_recent(vec![
            tracks[1].uri.clone(),
            tracks[2].uri.clone(),
            tracks[1].uri.clone(),
        ]);
        prefs.reorder(&tracks, &mut order);
        assert_eq!(order[0], 0);
        assert_eq!(&order[3..], &[2, 1]);
    }

    #[test]
    fn switching_styles_keeps_the_played_prefix_and_manual_queue() {
        let (mut e, _) = engine();
        e.apply_meta_command(PlayContext {
            label: "large".into(),
            uri: "spotify:playlist:large".into(),
            tracks: (0..10_000).map(|i| track(&i.to_string())).collect(),
            start: 12,
        });
        e.apply_meta_command(SetShuffle(true));
        for _ in 0..10 {
            e.queue.next_track(true);
        }
        e.apply_meta_command(PlayNext(track("manual")));
        let prefix = e.queue.shuffle_order[..=e.queue.shuffle_pos].to_vec();
        let storage = e.queue.shuffle_order.as_ptr();
        let current = e.queue.context_index;
        for mode in [
            ShuffleMode::Balanced,
            ShuffleMode::Fresh,
            ShuffleMode::Random,
        ] {
            assert!(!e.apply_meta_command(SetShuffleMode(mode)));
            assert_eq!(e.queue.context_index, current);
            assert_eq!(&e.queue.shuffle_order[..=e.queue.shuffle_pos], &prefix);
            assert_eq!(e.queue.shuffle_order.as_ptr(), storage);
            assert_eq!(e.state.upcoming[0].track.title, "manual");
            assert!(e
                .state
                .upcoming
                .iter()
                .skip(1)
                .all(|item| match item.source {
                    UpcomingSource::Context(index) => !prefix.contains(&index),
                    _ => false,
                }));
            let mut all = e.queue.shuffle_order.clone();
            all.sort_unstable();
            assert!(all.into_iter().eq(0..10_000));
        }
    }

    #[test]
    fn session_metadata_is_shared_until_the_saved_list_changes() {
        let (mut e, _) = engine();
        e.apply_meta_command(playlist("one"));
        e.apply_meta_command(playlist("two"));
        let saved = e.state.sessions.clone();
        assert_eq!(saved[0].label, "one");
        e.apply_meta_command(AddToQueue(track("x")));
        e.apply_meta_command(SetShuffle(true));
        e.apply_meta_command(Next);
        assert!(Arc::ptr_eq(&saved, &e.state.sessions));
        e.apply_meta_command(playlist("three"));
        assert!(!Arc::ptr_eq(&saved, &e.state.sessions));
        assert_eq!(e.state.sessions[0].label, "two");
        e.apply_meta_command(ClearSessions);
        assert!(e.state.sessions.is_empty());
    }

    #[test]
    fn borrowed_queue_lookups_follow_filtered_order_when_moving_and_picking() {
        let mut q = QueueModel::new();
        q.set_context(
            "list".into(),
            "spotify:playlist:l".into(),
            vec![track("a"), track("b"), track("c"), track("d")],
            0,
        );
        q.listening.snoozes.insert(track("b").uri, u64::MAX);
        q.add_to_queue(track("x"));
        q.append_autoplay(vec![track("z")]);
        assert_eq!(
            q.upcoming_refs()
                .map(|(_, t)| t.title.as_str())
                .collect::<Vec<_>>(),
            ["x", "c", "d", "z"]
        );
        assert!(q.move_upcoming(1, 2));
        assert!(!q.move_upcoming(0, 1));
        assert_eq!(q.select_upcoming(1).unwrap().title, "d");
        assert_eq!(q.select_upcoming(0).unwrap().title, "x");
        assert_eq!(q.select_upcoming(1).unwrap().title, "z");
    }

    #[test]
    fn album_order_and_smart_transitions_respect_explicit_settings() {
        let mut q = QueueModel::new();
        let tracks = vec![track("a"), track("b"), track("c")];
        q.set_context(
            "list".into(),
            "spotify:playlist:one".into(),
            tracks.clone(),
            0,
        );
        q.set_shuffle(true);
        q.set_context("album".into(), "spotify:album:x".into(), tracks.clone(), 0);
        assert!(!q.shuffle);
        q.gapless = true;
        q.crossfade_ms = 5000;
        assert_eq!(q.next_transition(&tracks[0]).unwrap().1.length_ms, 5000);
        q.listening.smart_crossfade = true;
        assert!(q.next_transition(&tracks[0]).unwrap().1.is_gapless());
        q.play_next(track("d"));
        assert_eq!(q.next_transition(&tracks[0]).unwrap().1.length_ms, 5000);
        q.set_context("list".into(), "spotify:playlist:one".into(), tracks, 0);
        assert!(q.shuffle);
    }

    #[test]
    fn shuffle_keeps_the_crossfade_even_for_consecutive_album_tracks() {
        let mut q = QueueModel::new();
        let mut tracks = vec![track("a"), track("b")];
        for (i, song) in tracks.iter_mut().enumerate() {
            song.album = Some(catalog::AlbumRef {
                uri: "spotify:album:a".into(),
                name: "a".into(),
            });
            song.track_number = i as u32 + 1;
        }
        q.set_context(
            "list".into(),
            "spotify:playlist:l".into(),
            tracks.clone(),
            0,
        );
        q.listening.smart_crossfade = true;
        q.gapless = true;
        q.crossfade_ms = 3000;
        assert!(q.next_transition(&tracks[0]).unwrap().1.is_gapless());
        q.set_shuffle(true);
        assert_eq!(q.next_transition(&tracks[0]).unwrap().1.length_ms, 3000);
    }

    #[test]
    fn previous_traces_manual_queue_and_skips_failed_starts() {
        let mut q = QueueModel::new();
        q.set_context(
            "list".into(),
            "spotify:playlist:l".into(),
            vec![track("a"), track("b"), track("c")],
            0,
        );
        assert!(q.started(&track("a"), false));
        q.play_next(track("x"));
        let x = q.next_track(false).unwrap();
        assert!(!q.started(&x, false));
        let _failed = q.next_track(true).unwrap();
        let c = q.next_track(true).unwrap();
        assert!(q.started(&c, false));
        let back = q.previous_track().unwrap();
        assert_eq!(back.title, "x");
        q.started(&back, false);
        let back = q.previous_track().unwrap();
        assert_eq!(back.title, "a");
        q.started(&back, false);
        assert_eq!(q.next_track(false).unwrap().title, "x");
        assert_eq!(q.next_track(false).unwrap().title, "b");
    }

    fn restored(played: Vec<Track>, shuffle: bool) -> Engine {
        let (mut e, _) = engine();
        e.queue.shuffle = shuffle;
        e.apply_meta_command(Restore {
            label: "list".into(),
            uri: "spotify:playlist:l".into(),
            tracks: vec![track("z"), track("a"), track("b")],
            index: 1,
            position_ms: 90_000,
            volume: 1.,
            played: Some(played),
        });
        assert!(e.pending.is_none(), "restoring does not start anything");
        e
    }

    fn step(e: &mut Engine, command: PlayerCommand) -> String {
        assert!(e.apply_meta_command(command));
        let track = e.pending.take().unwrap();
        e.queue.started(&track, false);
        track.title
    }

    #[test]
    fn previous_goes_on_with_songs_from_before_a_restart() {
        // The song that is restored was the last one played.
        let played = || vec![track("a"), track("x"), track("y")];
        for resumed in [false, true] {
            let mut e = restored(played(), false);
            if resumed {
                e.queue.started(&track("a"), false);
            }
            assert!(e.queue.leaves_resumed(), "it does not start over first");
            assert_eq!(step(&mut e, Previous), "x");
            assert!(!e.queue.leaves_resumed());
            assert_eq!(step(&mut e, Previous), "y");
            for title in ["x", "a", "b"] {
                assert_eq!(step(&mut e, Next), title);
            }
            assert_eq!(step(&mut e, Previous), "a");
        }
        let mut e = restored(played(), true);
        assert_eq!(step(&mut e, Previous), "x");
        assert_eq!(step(&mut e, Next), "a");
    }

    #[test]
    fn earlier_songs_arrive_late_and_survive_a_transfer_but_not_a_new_start() {
        let mut e = restored(Vec::new(), false);
        assert!(!e.queue.leaves_resumed());
        e.apply_meta_command(SetEarlier(vec![track("x")]));
        e.apply_meta_command(Transfer {
            label: "list".into(),
            uri: "spotify:playlist:l".into(),
            tracks: vec![track("a"), track("b")],
            index: 0,
            position_ms: 90_000,
            paused: true,
        });
        assert!(e.queue.leaves_resumed());
        assert_eq!(step(&mut e, Previous), "x");

        let mut e = restored(vec![track("x")], false);
        e.apply_meta_command(playlist("new"));
        e.pending = None;
        e.apply_meta_command(SetEarlier(vec![track("x")]));
        assert!(!e.queue.leaves_resumed());
        assert!(!e.apply_meta_command(Previous));
    }

    #[test]
    fn snooze_skips_automatic_selection_but_expiration_and_explicit_play_work() {
        let (mut e, _) = engine();
        e.apply_meta_command(playlist("one"));
        let snoozes = [(track("b").uri, u64::MAX), (track("c").uri, 1)].into();
        e.apply_meta_command(SetSnoozes(snoozes));
        assert_eq!(e.queue.peek_next().unwrap().title, "c");
        assert_eq!(e.state.upcoming[0].track.title, "c");
        e.apply_meta_command(PlayOnce(track("b")));
        assert_eq!(e.pending.take().unwrap().title, "b");
        e.apply_meta_command(Next);
        assert_eq!(e.pending.take().unwrap().title, "a");
        assert_eq!(e.queue.next_track(true).unwrap().title, "c");
    }

    #[test]
    fn once_respects_idle_playback_and_empty_or_newly_snoozed_return_points() {
        let (mut e, _) = engine();
        assert!(e.apply_meta_command(PlayOnce(track("empty"))));
        assert!(!e.can_autoplay());
        assert!(e.finish_once());
        assert!(e.pending.is_none() && e.state.now_playing.is_none());

        e.apply_meta_command(playlist("one"));
        e.state.now_playing = e.pending.take();
        e.state.position_ms = 4_000;
        e.apply_meta_command(PlayOnce(track("x")));
        e.state.now_playing = e.pending.take();
        e.state.playing = true;
        e.finish_once();
        assert!(e.state.paused && e.pending.is_none());
        assert_eq!(e.pending_seek, Some(4_000));

        e.state.playing = true;
        e.state.paused = false;
        e.apply_meta_command(PlayOnce(track("x")));
        e.state.now_playing = e.pending.take();
        e.apply_meta_command(SetSnoozes([(track("a").uri, u64::MAX)].into()));
        e.finish_once();
        assert_eq!(e.pending.unwrap().title, "b");
        assert_eq!(e.pending_seek, Some(0));
    }

    #[test]
    fn clips_follow_each_other_and_give_back_what_they_interrupted() {
        let clip = |name: &str| PlayClip { track: track(name), start_ms: 20_000 };
        let (mut e, _) = engine();
        e.apply_meta_command(playlist("one"));
        e.state.now_playing = e.pending.take();
        e.state.playing = true;
        e.state.position_ms = 4_000;
        assert!(!e.apply_meta_command(EndClips), "there is no clip to end");
        for name in ["x", "y"] {
            assert!(e.apply_meta_command(clip(name)));
            assert_eq!((e.pending.take().unwrap().title.as_str(), e.pending_seek.take()), (name, Some(20_000)));
            e.begin_track(track(name));
            assert!(e.state.clip);
        }
        assert!(e.apply_meta_command(EndClips));
        assert!(e.state.clip, "it is heard until the next song begins");
        let back = e.pending.take().unwrap();
        assert_eq!((back.title.as_str(), e.pending_seek), ("a", Some(4_000)));
        e.begin_track(back);
        assert!(!e.state.clip);
        e.pending_seek = None;

        // Played in full, it is no clip any more, and the end of the clips does not stop it.
        e.apply_meta_command(clip("x"));
        e.apply_meta_command(PlayOnce(track("x")));
        assert!(!e.sessions.in_clip() && e.pending_seek.is_none());
        assert!(!e.apply_meta_command(EndClips));
        assert!(e.finish_once());
        assert_eq!(e.pending.take().unwrap().title, "a");
    }

    #[test]
    fn queue_undo_preserves_additions_and_context_undo_recovers_position() {
        let (mut e, _) = engine();
        e.apply_meta_command(playlist("one"));
        e.state.now_playing = e.pending.take();
        e.state.position_ms = 22_000;
        e.apply_meta_command(AddToQueue(track("x")));
        e.apply_meta_command(AddToQueue(track("y")));
        e.apply_meta_command(RemoveQueued(0));
        assert_eq!(e.state.queued_duration_ms, 60_000);
        assert!(e.state.can_undo);
        assert!(!e.apply_meta_command(Undo));
        e.apply_meta_command(ClearQueue);
        e.apply_meta_command(AddToQueue(track("z")));
        e.apply_meta_command(Undo);
        assert_eq!(e.state.queued_count, 3);
        e.apply_meta_command(PlayTrack(track("other")));
        assert!(e.apply_meta_command(Undo));
        assert_eq!(e.pending.take().unwrap().title, "a");
        assert_eq!(e.pending_seek, Some(22_000));
        assert_eq!(
            e.queue
                .up_next
                .iter()
                .map(|t| t.title.as_str())
                .collect::<Vec<_>>(),
            ["x", "y", "z"]
        );
        assert!(!e.state.can_undo);
    }

    #[test]
    fn sessions_round_trip_keep_five_and_honor_privacy() {
        let file = std::env::temp_dir().join(format!(
            "mystify-history-{}-{}.json",
            std::process::id(),
            time_seed(1)
        ));
        let (mut e, _) = engine();
        e.apply_meta_command(SetSessionFile(Some(file.clone())));
        for n in 0..8 {
            e.apply_meta_command(playlist(&n.to_string()));
            e.state.now_playing = e.pending.take();
            e.state.position_ms = n * 100;
            e.apply_meta_command(SetShuffle(true));
            e.apply_meta_command(AddToQueue(track("x")));
        }
        e.apply_meta_command(SetSessionFile(None));
        assert!(e.state.sessions.is_empty());
        e.apply_meta_command(playlist("private"));
        assert!(e.state.sessions.is_empty());
        e.apply_meta_command(SetSessionFile(Some(file.clone())));
        assert_eq!(e.state.sessions.len(), 5);
        assert_eq!(e.state.sessions[0].label, "6");
        assert_eq!(e.state.sessions[4].label, "2");
        assert!(e.apply_meta_command(ResumeSession(0)));
        assert_eq!(e.pending_seek, Some(600));
        assert_eq!(e.state.queued_count, 1);
        assert!(e.state.shuffle);
        e.apply_meta_command(ClearSessions);
        e.apply_meta_command(SetSessionFile(None));
        let saved: Saved<Session> = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        std::fs::remove_file(&file).unwrap();
        assert!(saved.sessions.is_empty());
        assert!(saved.shuffle_by_playlist["spotify:playlist:6"]);
    }

    #[test]
    fn changing_the_default_device_with_protection_requires_manual_resume() {
        let (mut e, _) = engine();
        e.begin_track(track("a"));
        e.state.playing = true;
        e.state.audio_loading = false;
        e.state.position_ms = 3_000;
        e.pause_on_disconnect = true;
        let generation = e.state.playback_generation;
        assert!(e.apply_meta_command(DefaultOutputChanged(Some("speakers".into()))));
        assert!(e.state.paused && !e.state.playing);
        assert!(e.pending.is_none());
        assert_eq!(e.pending_seek, Some(3_000));
        e.apply_meta_command(SetOutput(Some("headphones".into())));
        assert!(e.state.paused && e.pending.is_none());
        assert!(e.apply_meta_command(SetPaused(false)));
        let track = e.pending.take().unwrap();
        e.begin_track(track);
        assert_eq!(e.state.playback_generation, generation);
    }

    #[test]
    fn missing_or_lost_output_parks_at_position_and_sleep_gain_keeps_volume() {
        let (mut e, _) = engine();
        e.begin_track(track("a"));
        e.state.playing = true;
        e.pause_on_disconnect = true;
        e.apply_meta_command(SetVolume(0.7));
        e.apply_meta_command(SetSleepGain(0.25));
        assert_eq!(e.state.volume, 0.7);
        assert_eq!(e.sleep_gain, 0.25);
        e.reopen_output(7_000);
        assert!(e.pending.is_none() && e.state.paused && !e.state.playing);
        assert_eq!(e.pending_seek, Some(7000));
        e.start_output(Err("audio output device unavailable".into()), 60_000, 0, 0);
        assert_eq!(e.state.output_lost_serial, 2);
        assert_eq!(e.state.position_ms, 7000);
        assert!(e.state.paused && !e.state.audio_loading);
    }

    #[test]
    fn clear_upcoming_and_remove_upcoming_clean_all_sections_with_undo() {
        let (mut e, _) = engine();
        e.apply_meta_command(playlist("mix"));
        e.state.now_playing = e.pending.take();
        e.apply_meta_command(AddToQueue(track("q1")));
        e.queue.append_autoplay(vec![track("auto1"), track("auto2")]);
        e.sync_queue_state();

        // Remove one context track ("b" at index 1) and one autoplay track ("auto1" at index 0).
        e.apply_meta_command(RemoveUpcoming(UpcomingSource::Context(1)));
        assert!(!e.state.upcoming.iter().any(|u| u.track.title == "b"));
        e.apply_meta_command(RemoveUpcoming(UpcomingSource::Autoplay(0)));
        assert!(!e.state.upcoming.iter().any(|u| u.track.title == "auto1"));

        // Clear all upcoming (user queue + remaining context + autoplay).
        e.apply_meta_command(ClearUpcoming);
        assert!(e.state.upcoming.is_empty());
        assert_eq!(e.queue.current_track().unwrap().title, "a");
        assert!(e.state.can_undo);

        // Undo restores the cleared upcoming tracks without restarting the current song.
        assert!(!e.apply_meta_command(Undo));
        assert!(e.state.upcoming.iter().any(|u| u.track.title == "q1"));
        assert!(e.state.upcoming.iter().any(|u| u.track.title == "auto2"));
    }

    #[test]
    fn unplayable_tracks_are_rejected_without_relinking_or_queuing() {
        let (mut e, _) = engine();
        let mut gone = track("gone");
        gone.playable = false;

        assert!(!e.apply_meta_command(PlayTrack(gone.clone())));
        assert!(e.pending.is_none());
        assert!(e.state.error.as_deref().is_some_and(|m| m.contains("not available")));

        e.state.error = None;
        assert!(!e.apply_meta_command(PlayContext {
            label: "Liked Songs".into(),
            uri: "spotify:collection:tracks".into(),
            tracks: vec![gone.clone(), track("other")],
            start: 0,
        }));
        assert!(e.pending.is_none());
        assert!(e.state.error.is_some());

        e.apply_meta_command(AddToQueue(gone.clone()));
        e.apply_meta_command(PlayNext(gone));
        assert!(e.queue.up_next.is_empty());
    }

    #[test]
    fn smart_shuffle_interleaves_dedups_and_supports_queue_operations() {
        let (mut e, _) = engine();
        let tracks: Vec<_> = (0..6).map(|i| track(&format!("ctx{i}"))).collect();
        e.apply_meta_command(PlayContext {
            label: "mix".into(),
            uri: "spotify:playlist:mix".into(),
            tracks,
            start: 0,
        });
        e.state.now_playing = e.queue.current_track();
        e.apply_meta_command(SetShuffle(true));
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Smart));

        // Duplicate context URI and unplayable URI should be ignored.
        let mut unplayable = track("bad");
        unplayable.playable = false;
        let recs = vec![
            track("ctx1"),
            unplayable,
            track("rec0"),
            track("rec1"),
            track("rec2"),
        ];
        assert_eq!(e.queue.apply_smart_tracks(recs), 3);
        e.sync_queue_state();

        let sources: Vec<_> = e.state.upcoming.iter().map(|u| u.source).collect();
        // 5 remaining context tracks + 2 smart recommendations (after 2 ctx, then after 3 ctx).
        assert_eq!(sources.len(), 7);
        assert!(matches!(sources[0], UpcomingSource::Context(_)));
        assert!(matches!(sources[1], UpcomingSource::Context(_)));
        assert!(matches!(sources[2], UpcomingSource::SmartShuffle(0)));
        assert!(matches!(sources[3], UpcomingSource::Context(_)));
        assert!(matches!(sources[4], UpcomingSource::Context(_)));
        assert!(matches!(sources[5], UpcomingSource::Context(_)));
        assert!(matches!(sources[6], UpcomingSource::SmartShuffle(1)));

        // peek_next matches next_track, and previous_track walks back across smart tracks.
        let first_expected = e.queue.peek_next().unwrap().uri.clone();
        let first = e.queue.next_track(true).unwrap();
        assert_eq!(first.uri, first_expected);
        let _second = e.queue.next_track(true).unwrap();
        let smart = e.queue.next_track(true).unwrap();
        assert_eq!(smart.title, "rec0");
        assert!(!e.queue.from_context());
        assert_eq!(e.queue.current_track().unwrap().title, "rec0");
        let back = e.queue.previous_track().unwrap();
        assert!(back.title.starts_with("ctx"));
        assert!(e.queue.from_context());

        // Moving upcoming smart recommendation later and back earlier works.
        assert!(matches!(e.queue.upcoming(10)[0].source, UpcomingSource::SmartShuffle(0)));
        assert!(e.queue.move_upcoming(0, 1));
        assert!(matches!(e.queue.upcoming(10)[1].source, UpcomingSource::SmartShuffle(0)));
        assert!(e.queue.move_upcoming(1, 0));
        assert!(matches!(e.queue.upcoming(10)[0].source, UpcomingSource::SmartShuffle(0)));

        // Removing an upcoming smart recommendation drops only that entry.
        assert!(e.queue.remove_smart_upcoming(0));
        assert!(!e.queue.upcoming(10).iter().any(|u| u.track.title == "rec0"));

        // Removing a context track adjusts smart_order indices without breaking.
        let before_ctx_count = e.queue.context_tracks.len();
        let victim = e
            .queue
            .upcoming(10)
            .into_iter()
            .find_map(|u| match u.source {
                UpcomingSource::Context(i) => Some(i),
                _ => None,
            })
            .unwrap();
        assert!(e.queue.remove_context_upcoming(victim));
        assert_eq!(e.queue.context_tracks.len(), before_ctx_count - 1);

        // Selecting a smart recommendation directly plays it.
        let picked = e.queue.select_source(UpcomingSource::SmartShuffle(1)).unwrap();
        assert_eq!(picked.title, "rec1");
        assert_eq!(e.queue.smart_current, Some(1));

        // Switching away from Smart clears smart_order without reallocating shuffle_order.
        let storage = e.queue.shuffle_order.as_ptr();
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Balanced));
        assert_eq!(e.queue.shuffle_order.as_ptr(), storage);
        assert!(e.queue.smart_order.is_empty());
        assert!(e.queue.smart_current.is_none());

        // Switching back re-applies cached smart_tracks cleanly, and disabling shuffle hides them.
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Smart));
        assert!(!e.queue.smart_order.is_empty());
        e.apply_meta_command(SetShuffle(false));
        assert!(e.queue.smart_order.is_empty());
        e.apply_meta_command(SetShuffle(true));
        assert!(!e.queue.smart_order.is_empty());

        // RepeatMode::Context wraps after finishing smart_order.
        e.queue.repeat = RepeatMode::Context;
        while e.queue.smart_pos + 1 < e.queue.smart_order.len() {
            assert!(e.queue.next_track(true).is_some());
        }
        assert!(e.queue.peek_next().is_none());
        assert!(e.queue.next_track(true).is_some());
        assert!(!e.queue.smart_order.is_empty());
    }

    #[test]
    fn switching_shuffle_modes_reorders_similar_songs_autoplay_queue() {
        let (mut e, _) = engine();
        // Match real app startup: no session file on disk, local history enabled.
        e.apply_meta_command(SetSessionFile(None));
        e.apply_meta_command(SetLocalHistory(true));

        // Single track by artist "a" with Similar songs (autoplay) queued behind it.
        e.apply_meta_command(PlayTrack(track("a0")));
        e.state.now_playing = e.pending.take();
        let similar = vec![
            track("a1"),
            track("a2"),
            track("b1"),
            track("b2"),
            track("c1"),
            track("d1"),
            track("e1"),
        ];
        let original_titles: Vec<String> = similar.iter().map(|t| t.title.clone()).collect();
        assert_eq!(e.queue.append_autoplay(similar), original_titles.len());
        e.sync_queue_state();

        // Turn shuffle on and switch to Balanced: must avoid artist "a" first and space artists.
        e.apply_meta_command(SetShuffle(true));
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Balanced));
        let balanced: Vec<String> = e
            .state
            .upcoming
            .iter()
            .map(|u| u.track.title.clone())
            .collect();
        assert_eq!(balanced.len(), original_titles.len());
        assert_ne!(
            &balanced[0][..1],
            "a",
            "Balanced must avoid repeating the playing track's artist first"
        );
        assert!(balanced
            .windows(2)
            .all(|pair| pair[0][..1] != pair[1][..1]));

        // Switch to Fresh with recent tracks: most recently played must move to the end.
        e.apply_meta_command(SetRecentTracks(vec![
            track("c1").uri,
            track("b1").uri,
        ]));
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Fresh));
        let fresh: Vec<String> = e
            .state
            .upcoming
            .iter()
            .map(|u| u.track.title.clone())
            .collect();
        assert_eq!(fresh.len(), original_titles.len());
        assert_eq!(&fresh[fresh.len() - 2..], ["b1", "c1"]);

        // Switch to Smart and Random: every unplayed Similar song stays present once.
        for mode in [ShuffleMode::Smart, ShuffleMode::Random] {
            e.apply_meta_command(SetShuffleMode(mode));
            let mut titles: Vec<String> = e
                .state
                .upcoming
                .iter()
                .map(|u| u.track.title.clone())
                .collect();
            titles.sort();
            let mut expected = original_titles.clone();
            expected.sort();
            assert_eq!(titles, expected);
        }

        // Play two Similar songs, then switch modes: already-played prefix stays untouched.
        let played1 = step(&mut e, Next);
        let played2 = step(&mut e, Next);
        e.state.now_playing = e.queue.current_track();
        let prefix_before: Vec<String> = e.queue.autoplay_tracks[..e.queue.autoplay_next]
            .iter()
            .map(|t| t.title.clone())
            .collect();
        assert_eq!(prefix_before, [played1.clone(), played2.clone()]);
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Fresh));
        let prefix_after: Vec<String> = e.queue.autoplay_tracks[..e.queue.autoplay_next]
            .iter()
            .map(|t| t.title.clone())
            .collect();
        assert_eq!(prefix_after, prefix_before);
        assert_eq!(e.state.upcoming.len(), original_titles.len() - 2);
        assert!(!e
            .state
            .upcoming
            .iter()
            .any(|u| u.track.title == played1 || u.track.title == played2));

        // Clear autoplay and Undo preserves original arrival metadata so turning shuffle off restores order.
        e.apply_meta_command(ClearAutoplay);
        assert!(e.state.upcoming.is_empty());
        assert!(!e.apply_meta_command(Undo));
        assert_eq!(e.state.upcoming.len(), original_titles.len() - 2);

        // Turning shuffle off restores the remaining unplayed Similar songs to arrival order
        // without re-adding already-played songs.
        e.apply_meta_command(SetShuffle(false));
        let restored: Vec<String> = e
            .state
            .upcoming
            .iter()
            .map(|u| u.track.title.clone())
            .collect();
        let expected_restored: Vec<String> = original_titles
            .into_iter()
            .filter(|t| t != &played1 && t != &played2)
            .collect();
        assert_eq!(restored, expected_restored);

        // Previous still walks back through the exact played Similar songs.
        assert_eq!(step(&mut e, Previous), played1);
    }

    #[test]
    fn autoplay_shuffle_handles_empty_and_single_track_tails_cleanly() {
        let (mut e, _) = engine();
        e.apply_meta_command(PlayTrack(track("a0")));
        e.state.now_playing = e.pending.take();
        e.apply_meta_command(SetShuffle(true));
        for mode in [
            ShuffleMode::Balanced,
            ShuffleMode::Fresh,
            ShuffleMode::Smart,
            ShuffleMode::Random,
        ] {
            e.apply_meta_command(SetShuffleMode(mode));
            assert!(e.state.upcoming.is_empty());
        }
        assert_eq!(e.queue.append_autoplay(vec![track("b1")]), 1);
        e.sync_queue_state();
        for mode in [
            ShuffleMode::Balanced,
            ShuffleMode::Fresh,
            ShuffleMode::Smart,
            ShuffleMode::Random,
        ] {
            e.apply_meta_command(SetShuffleMode(mode));
            assert_eq!(e.state.upcoming.len(), 1);
            assert_eq!(e.state.upcoming[0].track.title, "b1");
        }
        e.apply_meta_command(SetShuffle(false));
        assert_eq!(e.state.upcoming.len(), 1);
        assert_eq!(e.state.upcoming[0].track.title, "b1");
    }

    #[test]
    fn fresh_shuffle_works_without_session_file_and_honors_local_history_toggle() {
        let (mut e, _) = engine();
        e.apply_meta_command(SetSessionFile(None));
        e.apply_meta_command(SetLocalHistory(true));
        e.apply_meta_command(playlist("one"));
        let first = e.pending.take().unwrap();
        e.queue.started(&first, false);
        e.apply_meta_command(PlayContext {
            label: "mix".into(),
            uri: "spotify:playlist:mix".into(),
            tracks: vec![track("a"), track("b"), track("c"), track("d"), track("e")],
            start: 0,
        });
        assert!(
            e.state.sessions.is_empty(),
            "SetSessionFile(None) must keep resumable sessions disabled"
        );
        e.apply_meta_command(SetRecentTracks(vec![track("b").uri, track("c").uri]));
        // Playing track "d" also records into recent while local history is enabled.
        e.queue.started(&track("d"), false);
        e.apply_meta_command(SetShuffle(true));
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Fresh));
        let titles: Vec<&str> = e
            .state
            .upcoming
            .iter()
            .map(|u| u.track.title.as_str())
            .collect();
        // Order of recency (most recent first): d, b, c -> Fresh puts unplayed e first, then c, b, d.
        assert_eq!(titles, ["e", "c", "b", "d"]);

        // Disabling local history clears recency and ignores subsequent SetRecentTracks/started.
        e.apply_meta_command(SetLocalHistory(false));
        e.apply_meta_command(SetRecentTracks(vec![track("e").uri]));
        e.queue.started(&track("e"), false);
        assert!(e.queue.listening.recent.is_empty());
    }

    #[test]
    fn smart_shuffle_seed_handles_synthetic_contexts_and_ignores_local() {
        let (mut e, _) = engine();
        // Synthetic multi-track context (e.g. Artist Liked Songs) uses current track as seed context.
        e.apply_meta_command(PlayContext {
            label: "Liked by artist".into(),
            uri: "mystify:liked:spotify:artist:1".into(),
            tracks: vec![track("a"), track("b"), track("c")],
            start: 1,
        });
        assert_eq!(
            e.smart_shuffle_seed(),
            Some(("spotify:track:b".into(), "spotify:track:b".into()))
        );

        // Single track with empty context has no smart shuffle seed.
        e.apply_meta_command(PlayTrack(track("solo")));
        assert_eq!(e.smart_shuffle_seed(), None);

        // Local-files context has no smart shuffle seed.
        e.apply_meta_command(PlayContext {
            label: "Local".into(),
            uri: "spotify:local:folder".into(),
            tracks: vec![track("a"), track("b")],
            start: 0,
        });
        assert_eq!(e.smart_shuffle_seed(), None);
    }

    #[test]
    fn smart_shuffle_does_not_requeue_played_or_removed_recommendations() {
        let (mut e, _) = engine();
        let tracks: Vec<_> = (0..9).map(|i| track(&format!("ctx{i}"))).collect();
        e.apply_meta_command(PlayContext {
            label: "mix".into(),
            uri: "spotify:playlist:mix".into(),
            tracks,
            start: 0,
        });
        e.state.now_playing = e.queue.current_track();
        e.apply_meta_command(SetShuffle(true));
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Smart));
        let recs: Vec<_> = (0..4).map(|i| track(&format!("rec{i}"))).collect();
        assert_eq!(e.queue.apply_smart_tracks(recs), 4);
        e.sync_queue_state();

        // Advance to the first Smart recommendation ("rec0") and remove "rec1" from the queue.
        let _ = e.queue.next_track(true).unwrap();
        let _ = e.queue.next_track(true).unwrap();
        let playing_smart = e.queue.next_track(true).unwrap();
        assert_eq!(playing_smart.title, "rec0");
        e.state.now_playing = Some(playing_smart);
        e.apply_meta_command(RemoveUpcoming(UpcomingSource::SmartShuffle(1)));
        assert!(!e.state.upcoming.iter().any(|u| u.track.title == "rec1"));

        // Switching Smart -> Balanced -> Smart and toggling shuffle off/on must not
        // re-queue either the currently playing/played "rec0" or removed "rec1".
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Balanced));
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Smart));
        let titles: Vec<&str> = e.state.upcoming.iter().map(|u| u.track.title.as_str()).collect();
        assert!(!titles.contains(&"rec0"), "played smart track must not re-enter queue");
        assert!(!titles.contains(&"rec1"), "removed smart track must not resurrect");
        assert!(titles.contains(&"rec2"), "unused smart tracks must still interleave");

        e.apply_meta_command(SetShuffle(false));
        e.apply_meta_command(SetShuffle(true));
        let titles: Vec<&str> = e.state.upcoming.iter().map(|u| u.track.title.as_str()).collect();
        assert!(!titles.contains(&"rec0"));
        assert!(!titles.contains(&"rec1"));
        assert!(titles.contains(&"rec2"));

        // RepeatMode::Context wraparound resets played smart tracks while keeping removed ones out.
        e.queue.repeat = RepeatMode::Context;
        while e.queue.smart_pos + 1 < e.queue.smart_order.len() {
            assert!(e.queue.next_track(true).is_some());
        }
        assert!(e.queue.next_track(true).is_some());
        e.sync_queue_state();
        let wrapped: Vec<&str> = e.state.upcoming.iter().map(|u| u.track.title.as_str()).collect();
        assert!(!wrapped.contains(&"rec1"), "removed smart track stays excluded across repeat");
    }

    #[test]
    fn late_recent_tracks_and_dedup_update_active_fresh_queue() {
        let (mut e, _) = engine();
        e.apply_meta_command(SetSessionFile(None));
        e.apply_meta_command(SetLocalHistory(true));
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Fresh));
        e.apply_meta_command(SetShuffle(true));
        // Startup Restore arrives before local listening journal finishes loading.
        e.apply_meta_command(Restore {
            label: "mix".into(),
            uri: "spotify:playlist:mix".into(),
            tracks: vec![track("a"), track("b"), track("c"), track("d"), track("e")],
            index: 0,
            position_ms: 0,
            volume: 0.8,
            played: None,
        });
        assert!(e.queue.listening.recent.is_empty());

        // Late SetRecentTracks arrives with duplicates; must deduplicate and reorder immediately.
        let mut noisy = vec![track("b").uri; 50];
        noisy.push(track("c").uri);
        noisy.push(track("b").uri);
        noisy.push(track("d").uri);
        e.apply_meta_command(SetRecentTracks(noisy));
        let unique: Vec<&str> = e.queue.listening.recent.iter().map(String::as_str).collect();
        assert_eq!(unique, [track("b").uri, track("c").uri, track("d").uri]);
        let titles: Vec<&str> = e.state.upcoming.iter().map(|u| u.track.title.as_str()).collect();
        // Most recent first: b, c, d -> Fresh puts unplayed e first, then d, c, b.
        assert_eq!(titles, ["e", "d", "c", "b"]);

        // Replaying "d" moves it to the front without duplicating it in recent.
        e.queue.started(&track("d"), false);
        let after_replay: Vec<&str> = e.queue.listening.recent.iter().map(String::as_str).collect();
        assert_eq!(after_replay, [track("d").uri, track("b").uri, track("c").uri]);
    }

    #[test]
    fn autoplay_reorder_protects_autoplay_current_and_skips_unplayable_anchor() {
        let (mut e, _) = engine();
        let mut unplayable = track("b9");
        unplayable.playable = false;
        e.apply_meta_command(PlayContext {
            label: "mix".into(),
            uri: "spotify:playlist:mix".into(),
            tracks: vec![track("a0"), unplayable],
            start: 0,
        });
        e.state.now_playing = e.queue.current_track();
        e.apply_meta_command(SetShuffle(true));
        assert_eq!(
            e.queue.append_autoplay(vec![track("a1"), track("b1"), track("c1"), track("d1")]),
            4
        );
        // Balanced anchor must fall back to playable "a0" (artist "a"), not unplayable "b9".
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Balanced));
        let upcoming: Vec<&str> = e
            .state
            .upcoming
            .iter()
            .filter(|u| matches!(u.source, UpcomingSource::Autoplay(_)))
            .map(|u| u.track.title.as_str())
            .collect();
        assert_ne!(&upcoming[0][..1], "a");

        // Even if autoplay_next lags behind autoplay_current, reorder never moves autoplay_current.
        e.queue.autoplay_current = Some(1);
        e.queue.autoplay_next = 1;
        let current_uri = e.queue.autoplay_tracks[1].uri.clone();
        e.apply_meta_command(SetShuffleMode(ShuffleMode::Random));
        assert_eq!(e.queue.autoplay_tracks[1].uri, current_uri);
    }

    #[test]
    fn connecting_new_output_continues_while_disconnect_honors_pause_setting() {
        let (mut e, _) = engine();
        e.begin_track(track("a"));
        e.state.playing = true;
        e.state.paused = false;
        e.state.audio_loading = false;
        e.state.position_ms = 5_000;
        e.pause_on_disconnect = true;

        // Connecting a new default output while the old one stays active sends SetOutput.
        // It must not pause playback or report a disconnect.
        e.apply_meta_command(SetOutput(Some("bluetooth".into())));
        assert!(e.state.playing && !e.state.paused);
        assert_eq!(e.state.output_lost_serial, 0);

        // Actual disconnect with pause_on_disconnect=true parks playback and increments output_lost_serial.
        assert!(e.apply_meta_command(DefaultOutputChanged(Some("speakers".into()))));
        assert!(e.state.paused && !e.state.playing);
        assert_eq!(e.state.output_lost_serial, 1);

        // With pause_on_disconnect=false, an actual disconnect switches without parking.
        e.apply_meta_command(SetPauseOnDisconnect(false));
        e.state.playing = true;
        e.state.paused = false;
        e.apply_meta_command(DefaultOutputChanged(Some("headphones".into())));
        assert!(e.state.playing && !e.state.paused);
        assert_eq!(e.state.output_lost_serial, 1);
    }

    #[test]
    fn pitch_current_only_resets_on_next_and_repeat_but_survives_first_start_and_reopen() {
        let (mut e, _) = engine();
        e.eq.configure(mystify_audio::eq::EqConfig {
            pitch_semitones: 3.0,
            pitch_current_only: true,
            ..Default::default()
        });
        e.apply_meta_command(Restore {
            label: "mix".into(),
            uri: "spotify:playlist:mix".into(),
            tracks: vec![track("a"), track("b")],
            index: 0,
            position_ms: 0,
            volume: 0.8,
            played: None,
        });
        // First actual playback of the restored track keeps the shifted pitch.
        e.begin_track(track("a"));
        assert_eq!(e.eq.pitch_semitones(), 3.0);

        // Reopening the audio output on the same track preserves the shifted pitch.
        e.reopening_output = true;
        e.begin_track(track("a"));
        assert_eq!(e.eq.pitch_semitones(), 3.0);

        // Repeating the same track resets pitch back to 0.
        e.begin_track(track("a"));
        assert_eq!(e.eq.pitch_semitones(), 0.0);

        // Moving to a different track also resets pitch back to 0.
        e.eq.configure(mystify_audio::eq::EqConfig {
            pitch_semitones: -2.0,
            pitch_current_only: true,
            ..Default::default()
        });
        e.begin_track(track("b"));
        assert_eq!(e.eq.pitch_semitones(), 0.0);
    }
}
