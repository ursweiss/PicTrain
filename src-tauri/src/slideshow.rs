//! Pure slideshow engine logic: interval clamping, ordering (sequential /
//! random without immediate repeats) and repeat behaviour (once / endless).
//!
//! This module is deliberately free of Tauri and of heavy I/O so it can be
//! unit-tested in isolation. The frontend (`src/slideshow.js`) owns the timer
//! and the DOM; this module provides the backend's pure representation of
//! the same rules:
//!
//! - Interval: the configured interval (seconds) is clamped to a minimum of
//!   500 ms.
//! - Order: sequential advances by one and wraps around; random plays through
//!   a shuffled cycle of all indices with no immediate repeats (a fresh cycle
//!   never starts with the last-shown image).
//! - Repeat: `Once` stops at the last image (sequential) or when the shuffled
//!   cycle is exhausted (random); `Endless` wraps and continues.
//!
//! Transitions are intentionally not modelled here: the frontend (`viewer.js`)
//! owns the image-swap animation (`simple` / `fade` / `slide`, stored in
//! `settings.rs`); the engine itself only decides when the slideshow advances.
//! The frontend additionally excludes the transition duration from the
//! shown interval (the next tick fires `interval + transition` after the
//! previous one).

use crate::settings::{SlideshowOrder, SlideshowRepeat};

/// Minimum interval between slides, in milliseconds.
pub const MIN_INTERVAL_MS: u64 = 500;

/// Clamps a configured interval (seconds) to the minimum bound.
///
/// Non-finite/zero values are clamped to the minimum so the engine can
/// always schedule a tick.
pub fn clamp_interval_ms(seconds: u64) -> u64 {
    let ms = seconds.saturating_mul(1000);
    ms.max(MIN_INTERVAL_MS)
}

/// The result of an engine tick.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tick {
    /// Advance to this index.
    Advance(usize),
    /// The engine stopped (repeat = once and the playback is finished).
    Stop,
}

/// The next sequential index, wrapping from the last to the first image.
/// `index` is clamped into range first. Empty lists yield 0.
pub fn next_sequential(len: usize, index: usize) -> usize {
    if len == 0 {
        return 0;
    }
    let i = index.min(len - 1);
    (i + 1) % len
}

/// Repeat rule for a sequential cycle: stop when the current image is the
/// last one in the list.
pub fn should_stop_once_sequential(repeat: SlideshowRepeat, index: usize, len: usize) -> bool {
    repeat == SlideshowRepeat::Once && len > 0 && index >= len - 1
}

/// A tiny deterministic PRNG (SplitMix64) — no external dependencies, fully
/// reproducible for tests.
#[derive(Debug, Clone)]
struct SplitMix64 {
    state: u64,
}

impl SplitMix64 {
    fn new(seed: u64) -> Self {
        Self { state: seed }
    }

    fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E3779B97F4A7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
        z ^ (z >> 31)
    }

    /// Returns a value in `[0, n)`.
    fn below(&mut self, n: usize) -> usize {
        if n == 0 {
            return 0;
        }
        (self.next_u64() % n as u64) as usize
    }
}

/// A shuffled cycle of all indices with no immediate repeats.
///
/// Each cycle is a Fisher-Yates permutation of `[0, len)`. A fresh cycle is
/// never built with `avoid` (the last-shown index) as its first element, so
/// consecutive shown images never repeat. Within a cycle every index appears
/// exactly once, so there are no duplicates either.
#[derive(Debug, Clone)]
pub struct RandomCycle {
    len: usize,
    cycle: Vec<usize>,
    cursor: usize,
    active: bool,
    rng: SplitMix64,
}

impl RandomCycle {
    /// Creates a fresh cycle for `len` indices. `seed` drives the shuffle
    /// (tests use a fixed seed for reproducibility).
    pub fn new(len: usize, seed: u64) -> Self {
        Self {
            len,
            cycle: Vec::new(),
            cursor: 0,
            active: false,
            rng: SplitMix64::new(seed),
        }
    }

    /// Whether the current cycle has been fully played (the current image is
    /// the last one shown). A fresh (never-built) cycle is not exhausted.
    pub fn is_exhausted(&self) -> bool {
        self.active && self.cursor >= self.len
    }

    /// Resets the cycle so the next call rebuilds it.
    pub fn reset(&mut self) {
        self.cycle.clear();
        self.cursor = 0;
        self.active = false;
    }

    /// Changes the list length and resets the cycle.
    pub fn set_len(&mut self, len: usize) {
        self.len = len;
        self.reset();
    }

    /// Returns the next index in the cycle, or `None` when the cycle is
    /// exhausted and reshuffling is not allowed. `avoid` is the last-shown
    /// index: a freshly built cycle never starts with it.
    pub fn next(&mut self, avoid: Option<usize>, allow_reshuffle: bool) -> Option<usize> {
        if self.len == 0 {
            return None;
        }
        if self.cursor >= self.cycle.len() {
            if self.active && !allow_reshuffle {
                return None;
            }
            self.build(avoid);
        }
        let index = self.cycle[self.cursor];
        self.cursor += 1;
        Some(index)
    }

    fn build(&mut self, avoid: Option<usize>) {
        let mut cycle: Vec<usize> = (0..self.len).collect();
        // Fisher-Yates shuffle.
        for i in (1..cycle.len()).rev() {
            let j = self.rng.below(i + 1);
            cycle.swap(i, j);
        }
        // Avoid an immediate repeat of the last-shown image as the first
        // element of the new cycle (only when it can be avoided).
        if self.len > 1 {
            if let Some(a) = avoid {
                if cycle[0] == a {
                    loop {
                        let j = 1 + self.rng.below(self.len - 1);
                        if cycle[j] != a {
                            cycle.swap(0, j);
                            break;
                        }
                    }
                }
            }
        }
        self.cycle = cycle;
        self.cursor = 0;
        self.active = true;
    }
}

/// The slideshow engine state.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Idle,
    Playing,
    Paused,
    Stopped,
}

/// The pure slideshow engine: interval, order and repeat rules plus the
/// play/pause/resume/stop state machine. The frontend drives the timer; this
/// module decides *where* the engine goes and *when* it stops.
#[derive(Debug, Clone)]
pub struct Engine {
    len: usize,
    order: SlideshowOrder,
    repeat: SlideshowRepeat,
    state: State,
    random: RandomCycle,
}

impl Engine {
    /// Creates an idle engine for a list of `len` images.
    pub fn new(len: usize, order: SlideshowOrder, repeat: SlideshowRepeat, seed: u64) -> Self {
        Self {
            len,
            order,
            repeat,
            state: State::Idle,
            random: RandomCycle::new(len, seed),
        }
    }

    /// The current engine state.
    pub fn state(&self) -> State {
        self.state
    }

    /// Whether the engine is playing.
    pub fn is_playing(&self) -> bool {
        self.state == State::Playing
    }

    /// Changes the list length (resets the random cycle).
    pub fn set_len(&mut self, len: usize) {
        self.len = len;
        self.random.set_len(len);
    }

    /// Changes the order (resets the random cycle when it actually changes).
    pub fn set_order(&mut self, order: SlideshowOrder) {
        if order != self.order {
            self.order = order;
            self.random.reset();
        }
    }

    /// Changes the repeat behaviour (does not reset the random cycle).
    pub fn set_repeat(&mut self, repeat: SlideshowRepeat) {
        self.repeat = repeat;
    }

    /// Starts (or restarts) the engine. Starting after a stop begins a fresh
    /// cycle.
    pub fn play(&mut self) {
        if self.state == State::Stopped {
            self.random.reset();
        }
        self.state = State::Playing;
    }

    /// Pauses the engine (no-op unless it is playing).
    pub fn pause(&mut self) {
        if self.state == State::Playing {
            self.state = State::Paused;
        }
    }

    /// Resumes a paused engine (no-op otherwise).
    pub fn resume(&mut self) {
        if self.state == State::Paused {
            self.state = State::Playing;
        }
    }

    /// Stops the engine (any state).
    pub fn stop(&mut self) {
        self.state = State::Stopped;
    }

    /// Toggles between playing and paused.
    pub fn toggle(&mut self) {
        if self.state == State::Playing {
            self.pause();
        } else {
            self.play();
        }
    }

    /// Advances the engine for the image at `current`. Returns the next index
    /// or `Tick::Stop` when the repeat rule says to stop. Stopping sets the
    /// engine state to `Stopped`.
    pub fn tick(&mut self, current: usize) -> Tick {
        if self.len == 0 {
            self.state = State::Stopped;
            return Tick::Stop;
        }
        let current = current.min(self.len - 1);
        if self.repeat == SlideshowRepeat::Once {
            match self.order {
                SlideshowOrder::Sequential => {
                    if should_stop_once_sequential(self.repeat, current, self.len) {
                        self.state = State::Stopped;
                        return Tick::Stop;
                    }
                    return Tick::Advance(current + 1);
                }
                SlideshowOrder::Random => {
                    if self.random.is_exhausted() {
                        self.state = State::Stopped;
                        return Tick::Stop;
                    }
                    if let Some(next) = self.random.next(Some(current), false) {
                        return Tick::Advance(next);
                    }
                    self.state = State::Stopped;
                    return Tick::Stop;
                }
            }
        }
        // Endless: wrap around (sequential) or reshuffle (random).
        match self.order {
            SlideshowOrder::Sequential => Tick::Advance((current + 1) % self.len),
            SlideshowOrder::Random => match self.random.next(Some(current), true) {
                Some(next) => Tick::Advance(next),
                None => {
                    self.state = State::Stopped;
                    Tick::Stop
                }
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // --- interval math ------------------------------------------------------

    #[test]
    fn interval_clamped_to_minimum() {
        assert_eq!(clamp_interval_ms(0), MIN_INTERVAL_MS);
        assert_eq!(clamp_interval_ms(1), 1000);
        assert_eq!(clamp_interval_ms(5), 5000);
        assert_eq!(clamp_interval_ms(30), 30_000);
    }

    #[test]
    fn interval_saturates_on_huge_values() {
        assert_eq!(clamp_interval_ms(u64::MAX), u64::MAX);
    }

    // --- sequential ordering -------------------------------------------------

    #[test]
    fn sequential_advances_and_wraps() {
        assert_eq!(next_sequential(3, 0), 1);
        assert_eq!(next_sequential(3, 1), 2);
        assert_eq!(next_sequential(3, 2), 0); // wraps
    }

    #[test]
    fn sequential_clamps_out_of_range_index() {
        assert_eq!(next_sequential(3, 99), 0);
        assert_eq!(next_sequential(3, 0), 1);
        assert_eq!(next_sequential(0, 0), 0);
    }

    #[test]
    fn sequential_stop_at_last_image_once() {
        assert!(should_stop_once_sequential(SlideshowRepeat::Once, 2, 3));
        assert!(!should_stop_once_sequential(SlideshowRepeat::Once, 1, 3));
        assert!(!should_stop_once_sequential(SlideshowRepeat::Endless, 2, 3));
        assert!(!should_stop_once_sequential(SlideshowRepeat::Once, 0, 0));
    }

    // --- random cycle ---------------------------------------------------------

    #[test]
    fn random_cycle_is_a_permutation_of_the_list() {
        let mut cycle = RandomCycle::new(5, 42);
        let mut seen: Vec<usize> = Vec::new();
        for _ in 0..5 {
            let next = cycle.next(Some(0), false).expect("a cycle element");
            assert!(next < 5);
            seen.push(next);
        }
        let mut sorted = seen.clone();
        sorted.sort_unstable();
        assert_eq!(
            sorted,
            vec![0, 1, 2, 3, 4],
            "each index appears exactly once"
        );
    }

    #[test]
    fn random_cycle_has_no_immediate_repeats_across_reshuffles() {
        let mut cycle = RandomCycle::new(6, 7);
        let mut current = 0usize;
        for _ in 0..60 {
            let next = cycle
                .next(Some(current), true)
                .expect("endless cycle should always produce an index");
            assert_ne!(next, current, "no immediate repeats");
            current = next;
        }
    }

    #[test]
    fn random_cycle_is_exhausted_after_a_full_pass() {
        let mut cycle = RandomCycle::new(4, 99);
        assert!(!cycle.is_exhausted());
        for _ in 0..4 {
            cycle.next(Some(0), false).expect("a cycle element");
        }
        assert!(cycle.is_exhausted());
        // No reshuffle allowed: returns None.
        assert_eq!(cycle.next(Some(0), false), None);
    }

    #[test]
    fn random_cycle_reshuffles_avoiding_the_last_shown_index() {
        let mut cycle = RandomCycle::new(5, 1234);
        let mut current = 0usize;
        for _ in 0..30 {
            let next = cycle.next(Some(current), true).expect("an index");
            assert_ne!(next, current);
            current = next;
        }
    }

    #[test]
    fn random_cycle_set_len_resets_the_cycle() {
        let mut cycle = RandomCycle::new(5, 1);
        cycle.next(Some(0), false).expect("an index");
        cycle.set_len(3);
        assert!(!cycle.is_exhausted());
        let next = cycle.next(Some(0), false).expect("an index");
        assert!(next < 3);
    }

    // --- engine state machine --------------------------------------------------

    #[test]
    fn engine_starts_idle_and_transitions_through_play_pause_resume_stop() {
        let mut engine = Engine::new(3, SlideshowOrder::Sequential, SlideshowRepeat::Once, 42);
        assert_eq!(engine.state(), State::Idle);
        assert!(!engine.is_playing());

        engine.play();
        assert_eq!(engine.state(), State::Playing);
        assert!(engine.is_playing());

        engine.pause();
        assert_eq!(engine.state(), State::Paused);

        engine.resume();
        assert_eq!(engine.state(), State::Playing);

        engine.stop();
        assert_eq!(engine.state(), State::Stopped);
        assert!(!engine.is_playing());
    }

    #[test]
    fn pause_is_a_no_op_when_not_playing() {
        let mut engine = Engine::new(3, SlideshowOrder::Sequential, SlideshowRepeat::Once, 42);
        engine.pause();
        assert_eq!(engine.state(), State::Idle);
        engine.play();
        engine.stop();
        engine.pause();
        assert_eq!(engine.state(), State::Stopped);
    }

    #[test]
    fn resume_is_a_no_op_when_not_paused() {
        let mut engine = Engine::new(3, SlideshowOrder::Sequential, SlideshowRepeat::Once, 42);
        engine.resume();
        assert_eq!(engine.state(), State::Idle);
        engine.play();
        engine.resume();
        assert_eq!(engine.state(), State::Playing);
    }

    #[test]
    fn toggle_pauses_a_playing_engine_and_plays_a_stopped_one() {
        let mut engine = Engine::new(3, SlideshowOrder::Sequential, SlideshowRepeat::Once, 42);
        engine.toggle();
        assert_eq!(engine.state(), State::Playing);
        engine.toggle();
        assert_eq!(engine.state(), State::Paused);
        engine.toggle();
        assert_eq!(engine.state(), State::Playing);
        engine.stop();
        engine.toggle();
        assert_eq!(engine.state(), State::Playing);
    }

    // --- engine tick: sequential ---------------------------------------------

    #[test]
    fn sequential_once_advances_and_stops_at_the_last_image() {
        let mut engine = Engine::new(3, SlideshowOrder::Sequential, SlideshowRepeat::Once, 42);
        engine.play();
        assert_eq!(engine.tick(0), Tick::Advance(1));
        assert_eq!(engine.tick(1), Tick::Advance(2));
        // At the last image, repeat = once stops the engine.
        assert_eq!(engine.tick(2), Tick::Stop);
        assert_eq!(engine.state(), State::Stopped);
    }

    #[test]
    fn sequential_endless_wraps_around() {
        let mut engine = Engine::new(3, SlideshowOrder::Sequential, SlideshowRepeat::Endless, 42);
        engine.play();
        assert_eq!(engine.tick(2), Tick::Advance(0)); // last → first
        assert_eq!(engine.tick(0), Tick::Advance(1));
    }

    #[test]
    fn sequential_tick_clamps_out_of_range_index() {
        let mut engine = Engine::new(3, SlideshowOrder::Sequential, SlideshowRepeat::Endless, 42);
        engine.play();
        assert_eq!(engine.tick(99), Tick::Advance(0)); // clamped to last → wraps
    }

    // --- engine tick: random ---------------------------------------------------

    #[test]
    fn random_endless_never_repeats_the_current_image() {
        let mut engine = Engine::new(5, SlideshowOrder::Random, SlideshowRepeat::Endless, 42);
        engine.play();
        let mut current = 0usize;
        for _ in 0..25 {
            match engine.tick(current) {
                Tick::Advance(next) => {
                    assert_ne!(next, current, "no immediate repeats");
                    current = next;
                }
                Tick::Stop => panic!("endless random should never stop"),
            }
        }
    }

    #[test]
    fn random_once_stops_after_a_full_cycle() {
        let mut engine = Engine::new(4, SlideshowOrder::Random, SlideshowRepeat::Once, 42);
        engine.play();
        let mut current = 0usize;
        for i in 0..4 {
            match engine.tick(current) {
                Tick::Advance(next) => current = next,
                Tick::Stop => panic!("cycle should still have images at step {i}"),
            }
        }
        // Every image in the list has been shown — the next tick stops.
        assert_eq!(engine.tick(current), Tick::Stop);
        assert_eq!(engine.state(), State::Stopped);
    }

    #[test]
    fn random_tick_clamps_out_of_range_index() {
        let mut engine = Engine::new(4, SlideshowOrder::Random, SlideshowRepeat::Endless, 42);
        engine.play();
        match engine.tick(99) {
            Tick::Advance(next) => assert!(next < 4),
            Tick::Stop => panic!("endless random should never stop"),
        }
    }

    // --- engine lifecycle ------------------------------------------------------

    #[test]
    fn empty_list_stops_immediately() {
        let mut engine = Engine::new(0, SlideshowOrder::Sequential, SlideshowRepeat::Once, 42);
        engine.play();
        assert_eq!(engine.tick(0), Tick::Stop);
        assert_eq!(engine.state(), State::Stopped);
    }

    #[test]
    fn set_len_resets_the_random_cycle() {
        let mut engine = Engine::new(5, SlideshowOrder::Random, SlideshowRepeat::Once, 42);
        engine.play();
        engine.tick(0);
        engine.set_len(3);
        // A fresh cycle is built on the next tick.
        match engine.tick(0) {
            Tick::Advance(next) => assert!(next < 3),
            Tick::Stop => panic!("cycle should still have images"),
        }
    }

    #[test]
    fn play_after_stop_starts_a_fresh_cycle() {
        let mut engine = Engine::new(4, SlideshowOrder::Random, SlideshowRepeat::Once, 42);
        engine.play();
        engine.tick(0);
        engine.stop();
        engine.play(); // restart
        assert_eq!(engine.state(), State::Playing);
        match engine.tick(0) {
            Tick::Advance(next) => assert!(next < 4),
            Tick::Stop => panic!("a fresh cycle should produce an index"),
        }
    }

    #[test]
    fn changing_order_resets_the_random_cycle() {
        let mut engine = Engine::new(4, SlideshowOrder::Random, SlideshowRepeat::Endless, 42);
        engine.play();
        engine.tick(0);
        engine.set_order(SlideshowOrder::Sequential);
        // Sequential is now used: advance by one with wrap-around.
        assert_eq!(engine.tick(0), Tick::Advance(1));
        engine.set_order(SlideshowOrder::Random);
        match engine.tick(0) {
            Tick::Advance(next) => assert!(next < 4),
            Tick::Stop => panic!("endless random should never stop"),
        }
    }

    #[test]
    fn changing_repeat_does_not_reset_the_random_cycle() {
        let mut engine = Engine::new(4, SlideshowOrder::Random, SlideshowRepeat::Endless, 42);
        engine.play();
        let first = engine.tick(0);
        engine.set_repeat(SlideshowRepeat::Once);
        // The cycle is preserved: the next tick still returns an Advance.
        assert!(matches!(engine.tick(0), Tick::Advance(_)));
        let _ = first; // (the engine state is exercised by the second tick)
    }
}
