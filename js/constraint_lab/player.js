// Step player controller for stepping, scrubbing, and playing engine trace steps.
// Supports variable playback speed and notifies listeners whenever step index or play state changes.

export class TracePlayer {
    constructor(onChange) {
        this.onChange = onChange;
        this.steps = [];
        this.meta = { totalSteps: 0, recordedSteps: 0, budget: 0, truncated: false };
        this.index = -1;
        this.playing = false;
        this.speed = 1;
        this._timer = null;
    }

    load(trace, startAtEnd = false) {
        this.pause();
        this.steps = Array.isArray(trace?.steps) ? trace.steps : [];
        this.meta = {
            totalSteps: trace?.totalSteps ?? this.steps.length,
            recordedSteps: trace?.recordedSteps ?? this.steps.length,
            budget: trace?.budget ?? 0,
            truncated: Boolean(trace?.truncated)
        };
        if (this.steps.length === 0) {
            this.index = -1;
        } else {
            this.index = startAtEnd ? this.steps.length - 1 : 0;
        }
        this._emit();
    }

    clear() {
        this.pause();
        this.steps = [];
        this.meta = { totalSteps: 0, recordedSteps: 0, budget: 0, truncated: false };
        this.index = -1;
        this._emit();
    }

    currentStep() {
        if (this.index < 0 || this.index >= this.steps.length) return null;
        return this.steps[this.index];
    }

    seek(idx) {
        if (this.steps.length === 0) return;
        const clamped = Math.max(0, Math.min(this.steps.length - 1, Math.round(idx)));
        if (clamped !== this.index) {
            this.index = clamped;
            this._emit();
        }
    }

    stepForward() {
        if (this.steps.length === 0) return;
        if (this.index < this.steps.length - 1) {
            this.index += 1;
            this._emit();
        } else if (this.playing) {
            this.pause();
        }
    }

    stepBack() {
        if (this.steps.length === 0) return;
        this.pause();
        if (this.index > 0) {
            this.index -= 1;
            this._emit();
        }
    }

    jumpStart() {
        if (this.steps.length === 0) return;
        this.pause();
        this.index = 0;
        this._emit();
    }

    jumpEnd() {
        if (this.steps.length === 0) return;
        this.pause();
        this.index = this.steps.length - 1;
        this._emit();
    }

    play() {
        if (this.steps.length === 0) return;
        if (this.index >= this.steps.length - 1) {
            this.index = 0;
        }
        this.playing = true;
        this._schedule();
        this._emit();
    }

    pause() {
        const wasPlaying = this.playing;
        this.playing = false;
        if (this._timer !== null) {
            clearTimeout(this._timer);
            this._timer = null;
        }
        if (wasPlaying) this._emit();
    }

    togglePlay() {
        if (this.playing) this.pause();
        else this.play();
    }

    setSpeed(mult) {
        this.speed = Math.max(0.25, Math.min(8, Number(mult) || 1));
        if (this.playing) {
            if (this._timer !== null) clearTimeout(this._timer);
            this._schedule();
        }
        this._emit();
    }

    _schedule() {
        if (!this.playing) return;
        const baseDelay = this.steps.length > 120 ? 180 : 480;
        const delay = Math.max(40, Math.round(baseDelay / this.speed));
        this._timer = setTimeout(() => {
            this._timer = null;
            if (!this.playing) return;
            if (this.index < this.steps.length - 1) {
                this.index += 1;
                this._emit();
                this._schedule();
            } else {
                this.pause();
            }
        }, delay);
    }

    _emit() {
        if (typeof this.onChange === 'function') {
            this.onChange({
                step: this.currentStep(),
                index: this.index,
                count: this.steps.length,
                playing: this.playing,
                speed: this.speed,
                meta: this.meta
            });
        }
    }
}
