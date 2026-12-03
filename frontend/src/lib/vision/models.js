// MediaPipe vision models (Apache-2.0), loaded on demand. The WASM runtime ships with the app; model files are the
// official ones from Google's model storage. Each task tries the GPU (WebGL) first and falls back to the CPU.
import { FaceLandmarker, GestureRecognizer, ObjectDetector, PoseLandmarker } from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'

const fileset = { wasmLoaderPath, wasmBinaryPath }
const BASE = 'https://storage.googleapis.com/mediapipe-models'
export const MODEL_URLS = {
  lite0: `${BASE}/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite`,
  lite2: `${BASE}/object_detector/efficientdet_lite2/float16/1/efficientdet_lite2.tflite`,
  hands: `${BASE}/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task`,
  pose: `${BASE}/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`,
  face: `${BASE}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
}

async function make(Cls, modelAssetPath, options) {
  try {
    const task = await Cls.createFromOptions(fileset, { ...options, baseOptions: { modelAssetPath, delegate: 'GPU' } })
    return { task, delegate: 'GPU' }
  } catch {
    const task = await Cls.createFromOptions(fileset, { ...options, baseOptions: { modelAssetPath, delegate: 'CPU' } })
    return { task, delegate: 'CPU' }
  }
}

export const loadObjects = (model = 'lite0', scoreThreshold = 0.5, maxResults = 20) =>
  make(ObjectDetector, MODEL_URLS[model] || MODEL_URLS.lite0, { runningMode: 'VIDEO', scoreThreshold, maxResults })

// Still images (chat attachments): one shared detector in IMAGE mode, created on first use.
let imageDetector = null
export const loadObjectsImage = () => {
  imageDetector ||= make(ObjectDetector, MODEL_URLS.lite0, {
    runningMode: 'IMAGE',
    scoreThreshold: 0.45,
    maxResults: 25,
  }).catch((e) => {
    imageDetector = null // allow a retry (e.g. the model download failed while offline)
    throw e
  })
  return imageDetector
}

export const loadHands = () =>
  make(GestureRecognizer, MODEL_URLS.hands, {
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.6,
    minHandPresenceConfidence: 0.6,
    minTrackingConfidence: 0.5,
  })

export const loadPose = () =>
  make(PoseLandmarker, MODEL_URLS.pose, { runningMode: 'VIDEO', numPoses: 3, minPoseDetectionConfidence: 0.5 })

export const loadFace = () =>
  make(FaceLandmarker, MODEL_URLS.face, {
    runningMode: 'VIDEO',
    numFaces: 2,
    outputFaceBlendshapes: true,
    minFaceDetectionConfidence: 0.5,
  })
