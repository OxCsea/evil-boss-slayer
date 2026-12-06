const OfficeAudio = (() => {
  const storageKey = 'office-card-game-sound';
  const masterLevel = .34;
  let enabled;
  let context;
  let master;
  let noise;
  let nextOnset = 0;

  function audioContextType() {
    return window.AudioContext ?? window.webkitAudioContext;
  }

  function isEnabled() {
    if (enabled === undefined) {
      try {
        enabled = window.localStorage.getItem(storageKey) !== 'off';
      } catch {
        enabled = true;
      }
    }
    return enabled;
  }

  function setEnabled(value) {
    enabled = value;
    if (master) master.gain.value = value ? masterLevel : 0;
    try {
      window.localStorage.setItem(storageKey,value ? 'on' : 'off');
    } catch {
      // Some embedded browsers block storage. The switch still works for this session.
    }
  }

  function envelope(source, time, duration, level, filter) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(.0001,time);
    gain.gain.linearRampToValueAtTime(level,time + .004);
    gain.gain.exponentialRampToValueAtTime(.0001,time + duration);
    if (filter) {
      source.connect(filter);
      filter.connect(gain);
    } else source.connect(gain);
    gain.connect(master);
    source.start(time);
    source.stop(time + duration + .004);
    source.onended = () => {
      source.disconnect();
      filter?.disconnect();
      gain.disconnect();
    };
  }

  function tone(time, pitch, duration, level, shape = 'sine', endPitch = pitch) {
    const oscillator = context.createOscillator();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(pitch,time);
    oscillator.frequency.exponentialRampToValueAtTime(endPitch,time + duration);
    envelope(oscillator,time,duration,level);
  }

  function paper(time, duration, level, frequency) {
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = .8;
    envelope(source,time,duration,level,filter);
  }

  const cues = {
    start(time) {
      paper(time,.12,.36,1450);
      tone(time + .045,392,.12,.12,'triangle');
      tone(time + .12,523,.16,.11,'triangle');
    },
    draw(time) {
      paper(time,.11,.38,1600);
      paper(time + .055,.085,.28,2050);
    },
    flip(time) {
      paper(time,.14,.4,1550);
    },
    land(time) {
      paper(time,.065,.23,830);
      tone(time,214,.065,.17,'triangle',134);
    },
    pressure(time) {
      paper(time,.075,.27,1050);
      tone(time,270,.13,.23,'triangle',125);
    },
    counter(time) {
      tone(time,690,.085,.17,'triangle',800);
      tone(time + .055,1047,.12,.10);
    },
    turn(time) {
      tone(time,440,.11,.16,'triangle');
      tone(time + .085,587,.15,.13);
    },
    response(time) {
      tone(time,698,.10,.20,'triangle');
      tone(time + .11,698,.13,.16,'triangle');
    },
    win(time) {
      tone(time,392,.23,.16,'triangle');
      tone(time + .105,494,.23,.14,'triangle');
      tone(time + .22,659,.32,.16,'triangle');
    },
    loss(time) {
      tone(time,360,.18,.16,'triangle',300);
      tone(time + .13,240,.27,.14,'triangle',160);
    },
    drawResult(time) {
      tone(time,370,.14,.13,'triangle');
      tone(time + .11,330,.21,.12,'triangle');
    },
  };

  function play(cue) {
    if (!cue || !isEnabled() || context?.state !== 'running' || document.hidden) return;
    const when = Math.max(context.currentTime + .006,nextOnset);
    nextOnset = when + .055;
    cues[cue](when);
  }

  function unlock(cue) {
    if (!isEnabled()) return;
    try {
      if (!context) {
        const Audio = audioContextType();
        if (!Audio) return;
        const nextContext = new Audio();
        const nextMaster = nextContext.createGain();
        nextMaster.gain.value = masterLevel;
        nextMaster.connect(nextContext.destination);
        const nextNoise = nextContext.createBuffer(1,Math.ceil(nextContext.sampleRate * .16),nextContext.sampleRate);
        const samples = nextNoise.getChannelData(0);
        for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
        context = nextContext;
        master = nextMaster;
        noise = nextNoise;
      }
      if (context.state === 'running') play(cue);
      else context.resume().then(() => play(cue)).catch(() => {});
    } catch {
      // Audio is optional and must not block a round on an unsupported device.
    }
  }

  return { available:()=>Boolean(audioContextType()), isEnabled, setEnabled, unlock, play };
})();
