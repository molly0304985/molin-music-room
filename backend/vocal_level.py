"""人声整形:外放录人声时,浏览器为了消回声会压麦克风,人声轨里还带一层伴奏串音。

直接原样叠进混音,人声就会忽大忽小。这里做三件事:
  1) 90Hz 高通,去掉低频隆隆声;
  2) 往 -20dB 拉电平,压掉约七成起伏(唱得轻的抬一点,唱得响的压一点);
  3) 没在唱的时候把串音压下去,不给它抬电平。
页面里的 JS 版本(vocal_shape_js)和这里是同一套参数,本机混音和琴房混音听起来一致。
"""
import wave

import numpy as np
from scipy.signal import butter, lfilter, sosfilt

THR_VOICE = 10 ** (-40 / 20)   # 低于这个算「没在唱」
TARGET = 10 ** (-14 / 20)      # 目标电平
FLAT = 0.32                    # 保留多少起伏(越小越平)
MAX_UP = 10 ** (12 / 20)
MAX_DOWN = 10 ** (-12 / 20)
FLOOR = 10 ** (-16 / 20)
TAU_LEVEL = 0.045              # 电平跟随的时间常数(秒)
TAU_GATE = 0.050               # 静音判断的时间常数(秒)
TAU_VOICE = 0.015              # 「还在唱」的判断要更快,不然停唱后串音会被抬起来
BLOCK = 60                     # 分块处理,20 分钟的录音也不占内存


def level_vocal(x, rate):
    """x: float32 单声道 [-1,1];返回同长度 float32。"""
    sos = butter(2, 90, btype='highpass', fs=rate, output='sos')
    a_l, a_g, a_v = (np.exp(-1 / (rate * t)) for t in (TAU_LEVEL, TAU_GATE, TAU_VOICE))
    zi_hp = np.zeros((sos.shape[0], 2))
    zi_l = zi_g = zi_v = np.zeros(1)
    out = np.empty(len(x), dtype=np.float32)
    for start in range(0, len(x), rate * BLOCK):
        seg = x[start:start + rate * BLOCK]
        y, zi_hp = sosfilt(sos, seg, zi=zi_hp)
        power = y * y
        level_env, zi_l = lfilter([1 - a_l], [1, -a_l], power, zi=zi_l)
        gate_env, zi_g = lfilter([1 - a_g], [1, -a_g], power, zi=zi_g)
        voice_env, zi_v = lfilter([1 - a_v], [1, -a_v], power, zi=zi_v)
        e = np.sqrt(np.maximum(level_env, 1e-12))
        f = np.sqrt(np.maximum(gate_env, 1e-12))
        v = np.sqrt(np.maximum(voice_env, 1e-12))
        level = np.clip((TARGET / e) ** (1 - FLAT), MAX_DOWN, MAX_UP)
        gate = np.where(f < THR_VOICE, np.maximum(FLOOR, f / THR_VOICE), 1.0)
        # 抬电平只给「在唱」的部分:越靠近静音阈值抬得越少,免得把串音一起抬起来。
        voice = np.clip(v / THR_VOICE - 1, 0, 1)
        gain = gate * np.where(level > 1, 1 + (level - 1) * voice, level)
        out[start:start + len(seg)] = np.clip(y * gain, -1, 1)
    return out


def level_file(source, destination):
    """读一条单声道 16bit WAV,整形后写到 destination。"""
    with wave.open(str(source), 'rb') as w:
        if w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise ValueError('expected mono 16-bit WAV')
        rate = w.getframerate()
        data = np.frombuffer(w.readframes(w.getnframes()), dtype='<i2').astype(np.float32) / 32768
    pcm = np.round(level_vocal(data, rate) * 32767).astype('<i2')
    with wave.open(str(destination), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(pcm.tobytes())
    return rate
