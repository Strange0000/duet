import { BasicPitch } from '@spotify/basic-pitch/esm/inference.js';
import * as tf from '@tensorflow/tfjs';
import modelURL from '@spotify/basic-pitch/model/model.json?url';
import weightsURL from '@spotify/basic-pitch/model/group1-shard1of1.bin?url';

self.onmessage = async ({ data }) => {
  try {
    await tf.setBackend('cpu');
    const model = new BasicPitch(tf.loadGraphModel(new URL(modelURL, self.location.href).href, {
      weightUrlConverter: async () => new URL(weightsURL, self.location.href).href,
    }));
    const detected = new Set();
    await model.evaluateModel(data, frames => {
      for (const row of frames) {
        const strength = Math.max(...row);
        if (strength > .45) detected.add(row.indexOf(strength) + 21);
      }
    }, () => {});
    self.postMessage([...detected].sort((a,b) => a-b));
  } catch { self.postMessage(null); }
};
