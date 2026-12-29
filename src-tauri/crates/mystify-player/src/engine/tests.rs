use super::*;
use mystify_core::catalog::Track;

#[test]
fn narration_levels_quiet_clips_and_limits_peaks() {
    let mut speech = [0.08, -0.08];
    level_narration(&mut speech);
    assert!((speech[0] - 0.1585).abs() < 1e-5);
    assert_eq!(speech[0], -speech[1]);

    let mut quiet = [0.01; 1024];
    quiet[0] = -0.75;
    level_narration(&mut quiet);
    assert_eq!(quiet[1], 0.04);
    assert!((-1.0..-0.8).contains(&quiet[0]));
}

#[test]
fn narration_preserves_silence_and_loud_clips() {
    level_narration(&mut []);
    for mut clip in [[0.0; 2], [0.95, -0.3]] {
        let original = clip;
        level_narration(&mut clip);
        assert_eq!(clip, original);
    }
}

fn track(id: &str) -> Track {
    Track {
        uri: format!("spotify:track:{id}"),
        title: id.into(),
        artist_names: "Artist".into(),
        playable: true,
        ..Default::default()
    }
}

fn artist_track(id: &str, artist: &str) -> Track {
    let mut t = track(id);
    t.artists = vec![mystify_core::catalog::ArtistRef {
        uri: format!("spotify:artist:{artist}"),
        name: artist.into(),
    }];
    t
}

fn casting_album() -> Engine {
    let (mut e, _tx) = blends::engine();
    e.queue.set_context("Album".into(), "album".into(), vec![track("A"), track("B"), track("C")], 0);
    e.apply_meta_command(PlayerCommand::SetCastOutput(true));
    e.start_pending(track("A"));
    e
}

#[test]
fn cast_finished_uses_the_queue_then_the_album_without_starting_pc_audio() {
    let mut e = casting_album();
    e.queue.play_next(track("Q"));
    for (index, title) in ["Q", "B", "C"].iter().enumerate() {
        let generation = e.state.playback_generation;
        assert!(e.apply_meta_command(PlayerCommand::CastFinished { generation }));
        assert!(!e.apply_meta_command(PlayerCommand::CastFinished { generation }));
        let published = e.shared.lock().unwrap().clone();
        assert_eq!(published.now_playing.as_ref().unwrap().title, *title);
        assert_eq!(published.finished_serial, index as u64 + 1);
        assert_eq!(published.skip_serial, 0);
        assert_eq!(published.position_ms, 0);
        assert!(published.paused && !published.playing && !published.audio_loading);
        assert!(e.pending.is_none() && e.player.is_none());
    }
    // This local context has no autoplay continuation.
    let generation = e.state.playback_generation;
    assert!(e.cast_finished(generation));
    assert_eq!(e.state.playback_generation, generation);
    assert!(e.state.paused && e.pending.is_none());
}

#[test]
fn cast_finished_honors_shuffle_repeat_and_auto_advance() {
    let mut e = casting_album();
    e.queue.set_shuffle(true);
    let order = e.queue.upcoming(2);
    assert_eq!(order.len(), 2);
    for item in order {
        assert!(e.cast_finished(e.state.playback_generation));
        assert_eq!(e.state.now_playing.as_ref().unwrap().uri, item.track.uri);
    }
    let mut e = casting_album();
    e.queue.repeat = RepeatMode::Context;
    for title in ["B", "C", "A"] {
        assert!(e.cast_finished(e.state.playback_generation));
        assert_eq!(e.state.now_playing.as_ref().unwrap().title, title);
    }
    e.queue.play_next(track("Q"));
    e.queue.repeat = RepeatMode::Track;
    let previous = e.state.playback_generation;
    assert!(e.cast_finished(previous));
    assert_ne!(e.state.playback_generation, previous);
    assert_eq!(e.state.now_playing.as_ref().unwrap().title, "A");
    assert_eq!(e.queue.up_next.len(), 1);
    e.queue.auto_advance = false;
    let previous = e.state.playback_generation;
    assert!(e.cast_finished(previous));
    assert_eq!(e.state.playback_generation, previous);
    e.queue.auto_advance = true;
    e.queue.repeat = RepeatMode::Off;
    e.sleep_at_end = true;
    assert!(e.cast_finished(previous));
    assert_eq!(e.state.playback_generation, previous);
    assert_eq!(e.queue.up_next.len(), 1);
    assert!(!e.sleep_at_end);
}

#[test]
fn cast_finished_never_overrides_a_manual_next_in_flight() {
    let mut e = casting_album();
    let generation = e.state.playback_generation;
    assert!(e.apply_meta_command(PlayerCommand::Next));
    assert!(!e.cast_finished(generation));
    assert_eq!(e.pending.as_ref().unwrap().title, "B");
    assert_eq!(e.state.finished_serial, 0);
}

#[test]
fn blocked_artists_are_skipped_everywhere() {
    let mut q = QueueModel::new();
    q.set_blocked_artists(vec!["spotify:artist:a".into()]);
    let tracks = vec![
        artist_track("1", "a"),
        artist_track("2", "b"),
        artist_track("3", "a"),
        artist_track("4", "c"),
    ];
    q.set_context("Mix".into(), "spotify:playlist:1".into(), tracks, 1);
    q.add_to_queue(artist_track("q1", "a"));
    q.add_to_queue(artist_track("q2", "c"));
    let up: Vec<_> = q.upcoming(10).into_iter().map(|u| u.track.title).collect();
    assert_eq!(up, ["q2", "4"]);
    assert_eq!(q.next_track(true).unwrap().title, "q2");
    assert_eq!(q.next_track(true).unwrap().title, "4");
    assert!(q.next_track(true).is_none());
    assert_eq!(q.previous_track().unwrap().title, "2");
    assert!(q.previous_track().is_none());
    q.set_single(artist_track("5", "b"));
    assert_eq!(q.append_autoplay(vec![artist_track("x", "a"), artist_track("y", "b")]), 1);
    assert_eq!(q.next_track(true).unwrap().title, "y");
    q.set_blocked_artists(vec![]);
    q.set_context("Mix".into(), "spotify:playlist:1".into(), vec![artist_track("1", "a"), artist_track("2", "b")], 0);
    assert_eq!(q.next_track(true).unwrap().title, "2");
}

#[test]
fn dj_auto_skip_applies_to_start_paging_and_rewind() {
    let mut q = QueueModel::new();
    let mut voice = track("intro");
    voice.narration = Some(mystify_core::dj::Clip::from_mp3(vec![], "Hello".into()));
    q.skip_dj_speech = true;
    let set = vec![voice.clone(), voice.clone(), track("a")];
    q.set_context("DJ".into(), mystify_core::dj::URI.into(), set.clone(), 0);
    let old = q.revision;
    q.set_context("DJ".into(), mystify_core::dj::URI.into(), set, 0);
    q.append_dj(old, vec![track("stale")]);
    assert_eq!(q.current_track().unwrap().title, "a");
    assert!(q.previous_track().is_none());
    q.append_dj(q.revision, vec![voice, track("b")]);
    assert_eq!(q.upcoming(10).len(), 1);
    assert_eq!(q.next_track(true).unwrap().title, "b");
    assert_eq!(q.previous_track().unwrap().title, "a");
    q.skip_dj_speech = false;
    assert_eq!(q.next_track(true).unwrap().title, "intro");
}

#[test]
fn dj_pages_keep_order_and_restore_playback_options() {
    let mut q = QueueModel::new();
    q.repeat = RepeatMode::Track;
    q.set_shuffle(true);
    q.auto_advance = false;
    q.set_context("DJ".into(), mystify_core::dj::URI.into(), vec![track("speech"), track("a")], 0);
    assert!(q.auto_advance && !q.shuffle);
    assert_eq!(q.repeat, RepeatMode::Off);
    let revision = q.revision;
    q.append_dj(revision, vec![track("b")]);
    q.append_dj(revision, vec![track("stale")]);
    assert_eq!(q.current_track().unwrap().title, "speech");
    assert_eq!(q.select_upcoming(0).unwrap().title, "a");
    assert_eq!(q.next_track(true).unwrap().title, "b");
    assert!(q.next_track(true).is_none());
    q.set_single(track("other"));
    q.append_dj(q.revision, vec![track("stale")]);
    assert_eq!(q.context_tracks.len(), 1);
    assert!(q.shuffle && !q.auto_advance);
    assert_eq!(q.repeat, RepeatMode::Track);
}

#[test]
fn license_restricted_is_only_403() {
    let status = |code| SpotifyError::Status {
        status: code,
        body: String::new(),
    };
    assert!(license_restricted(&status(403)));
    assert!(!license_restricted(&status(401)));
    assert!(!license_restricted(&status(429)));
    assert!(!license_restricted(&SpotifyError::MissingToken));
}

#[test]
fn context_next_previous_and_repeat() {
    let mut q = QueueModel::new();
    let tracks: Vec<Track> = (0..3).map(|i| track(&i.to_string())).collect();
    q.set_context("ctx".into(), "spotify:playlist:p".into(), tracks, 0);
    assert_eq!(q.next_track(true).unwrap().uri, "spotify:track:1");
    assert_eq!(q.next_track(true).unwrap().uri, "spotify:track:2");
    assert!(q.next_track(true).is_none());
    q.repeat = RepeatMode::Context;
    assert_eq!(q.next_track(true).unwrap().uri, "spotify:track:0");
    assert_eq!(q.previous_track().unwrap().uri, "spotify:track:2");
    assert_eq!(q.previous_track().unwrap().uri, "spotify:track:1");
    let up = q.upcoming(10);
    assert_eq!(up.len(), 3);
    assert_eq!(up[0].track.uri, "spotify:track:2");
    assert_eq!(up[1].track.uri, "spotify:track:0");
    assert_eq!(up[2].track.uri, "spotify:track:1");
}

#[test]
fn user_queue_wins_over_context() {
    let mut q = QueueModel::new();
    q.set_context("ctx".into(), "c".into(), vec![track("a"), track("b")], 0);
    q.play_next(track("q1"));
    q.add_to_queue(track("q2"));
    let up = q.upcoming(10);
    assert_eq!(up[0].track.title, "q1");
    assert_eq!(up[1].track.title, "q2");
    assert_eq!(up[2].track.title, "b");
    assert_eq!(q.next_track(true).unwrap().title, "q1");
    assert_eq!(q.next_track(true).unwrap().title, "q2");
    assert_eq!(q.next_track(true).unwrap().title, "b");
    assert_eq!(q.context_index, 1);
}

#[test]
fn shuffle_visits_every_track_once() {
    let mut q = QueueModel::new();
    q.set_shuffle(true);
    let tracks: Vec<Track> = (0..8).map(|i| track(&i.to_string())).collect();
    q.set_context("ctx".into(), "c".into(), tracks, 3);
    let mut seen = vec![3usize];
    for _ in 0..7 {
        let t = q.next_track(true).unwrap();
        let idx: usize = t.title.parse().unwrap();
        assert!(!seen.contains(&idx), "duplicate {idx}");
        seen.push(idx);
    }
    assert!(q.next_track(true).is_none());
    seen.sort();
    assert_eq!(seen, (0..8).collect::<Vec<_>>());
}

#[test]
fn select_upcoming_user_and_context() {
    let mut q = QueueModel::new();
    q.set_context("ctx".into(), "c".into(), vec![track("a"), track("b"), track("c")], 0);
    q.add_to_queue(track("u"));
    let up = q.upcoming(10);
    assert_eq!(up.len(), 3); // u, b, c (context index 0 => next b)
    let picked = q.select_upcoming(0).unwrap();
    assert_eq!(picked.title, "u");
    assert!(q.up_next.is_empty());
    let picked = q.select_upcoming(1).unwrap(); // after removal upcoming = b, c
    assert_eq!(picked.title, "c");
    assert_eq!(q.context_index, 2);
}

#[test]
fn autoplay_continues_after_context_end() {
    let mut q = QueueModel::new();
    q.set_context("ctx".into(), "spotify:playlist:p".into(), vec![track("a"), track("b")], 0);
    assert_eq!(q.next_track(true).unwrap().title, "b");
    assert!(q.next_track(true).is_none());
    assert_eq!(q.append_autoplay(vec![track("x"), track("y")]), 2);
    assert_eq!(q.append_autoplay(vec![track("x"), track("z")]), 1);
    let up = q.upcoming(10);
    assert_eq!(up.len(), 3);
    assert_eq!(up[0].track.title, "x");
    assert!(matches!(up[0].source, UpcomingSource::Autoplay(0)));
    assert_eq!(q.next_track(true).unwrap().title, "x");
    assert_eq!(q.current_track().unwrap().title, "x");
    assert_eq!(q.next_track(true).unwrap().title, "y");
    assert_eq!(q.previous_track().unwrap().title, "x");
    assert_eq!(q.previous_track().unwrap().title, "b");
    assert_eq!(q.current_track().unwrap().title, "b");
    assert_eq!(q.next_track(true).unwrap().title, "x");
    assert_eq!(q.next_track(true).unwrap().title, "y");
    assert_eq!(q.next_track(true).unwrap().title, "z");
    assert!(q.next_track(true).is_none());
}

#[test]
fn shuffle_then_autoplay_keeps_context_order_intact() {
    let mut q = QueueModel::new();
    q.set_shuffle(true);
    let tracks: Vec<Track> = (0..4).map(|i| track(&i.to_string())).collect();
    q.set_context("ctx".into(), "spotify:playlist:p".into(), tracks, 0);
    for _ in 0..3 {
        assert!(q.next_track(true).is_some());
    }
    assert!(q.next_track(true).is_none());
    assert_eq!(q.append_autoplay(vec![track("x"), track("y")]), 2);
    let up = q.upcoming(10);
    assert_eq!(up.len(), 2);
    assert_eq!(up[0].track.title, "x");
    assert!(matches!(up[0].source, UpcomingSource::Autoplay(0)));
    assert_eq!(q.next_track(true).unwrap().title, "x");
    assert_eq!(q.next_track(true).unwrap().title, "y");
    assert!(q.next_track(true).is_none());
}

#[test]
fn select_upcoming_autoplay_track() {
    let mut q = QueueModel::new();
    q.set_context("ctx".into(), "spotify:playlist:p".into(), vec![track("a")], 0);
    q.append_autoplay(vec![track("x"), track("y"), track("z")]);
    let up = q.upcoming(10);
    assert_eq!(up[0].track.title, "x");
    assert_eq!(up[1].track.title, "y");
    let picked = q.select_upcoming(1).unwrap();
    assert_eq!(picked.title, "y");
    assert_eq!(q.current_track().unwrap().title, "y");
    assert_eq!(q.next_track(true).unwrap().title, "z");
    assert_eq!(q.previous_track().unwrap().title, "y");
}

#[test]
fn shuffle_does_not_readd_played_tracks_on_queue_pick_or_same_playlist_pick() {
    let mut q = QueueModel::new();
    q.set_shuffle(true);
    let tracks: Vec<Track> = (0..6).map(|i| track(&i.to_string())).collect();
    q.set_context("PL".into(), "spotify:playlist:1".into(), tracks.clone(), 0);
    // Advance two tracks so 3 tracks have been played and 3 remain.
    assert!(q.next_track(true).is_some());
    assert!(q.next_track(true).is_some());
    assert_eq!(q.upcoming(20).len(), 3);

    // Selecting the 2nd upcoming track in the queue advances without re-adding played songs.
    assert!(q.select_upcoming(1).is_some());
    assert_eq!(q.upcoming(20).len(), 1);

    // Picking an unplayed track in the same playlist keeps already-played tracks out of the queue.
    let remaining_idx: usize = q.upcoming(20)[0].track.title.parse().unwrap();
    q.set_context("PL".into(), "spotify:playlist:1".into(), tracks, remaining_idx);
    assert_eq!(q.upcoming(20).len(), 0);
}

#[test]
fn shuffle_with_repeat_context_does_not_duplicate_upcoming_playlist() {
    let mut q = QueueModel::new();
    q.set_shuffle(true);
    q.repeat = RepeatMode::Context;
    let tracks: Vec<Track> = (0..5).map(|i| track(&i.to_string())).collect();
    q.set_context("PL".into(), "spotify:playlist:repeat".into(), tracks, 0);
    // Repeat-context wraps once (5 total items, never 9 duplicated items).
    let up = q.upcoming(20);
    assert_eq!(up.len(), 5);
    assert!(q.next_track(true).is_some());
    assert_eq!(q.upcoming(20).len(), 5);
}
