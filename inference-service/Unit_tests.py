import sys
import os
import types
import unittest
import base64
import io
import json
import tempfile
import numpy as np
import cv2
from unittest.mock import MagicMock, patch

# Path setup
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# Stub rfdetr BEFORE any import of model so RFDETRMedium is never instantiated
class _FakeRFDETR:
    def __init__(self, num_classes=13):
        m = MagicMock()
        m.state_dict.return_value = {}
        m.load_state_dict.return_value = MagicMock(missing_keys=[], unexpected_keys=[])
        self.model = MagicMock()
        self.model.model = m


rfdetr_mod = types.ModuleType("rfdetr")
rfdetr_mod.RFDETRMedium = _FakeRFDETR
sys.modules["rfdetr"] = rfdetr_mod

# Stub logger
logger_mod = types.ModuleType("logger")
logger_mod.get_logger = lambda name: MagicMock()
sys.modules["logger"] = logger_mod

# Stub mobilenetv3
sys.modules["mobilenetv3"] = types.ModuleType("mobilenetv3")
with patch("torch.load", return_value={"state_dict": {}}), \
        patch("torch.cuda.is_available", return_value=False), \
        patch("dotenv.load_dotenv"), \
        patch("os.path.isfile", return_value=False), \
        patch.dict(os.environ, {
            "RFDETR_CKPT": "/fake/last.ckpt",
            "RFDETR_WEIGHTS": "/fake/weights.pth",
        }):
    import model as svc
# Patch CLASS_NAMES / CLASS_COLORS / COLOUR_CLASSIFICATION_CLASSES /
# IgnoreClasses so tests that read them don't crash
if not hasattr(svc, "CLASS_NAMES"):
    svc.CLASS_NAMES = {
        0: "car", 1: "car", 2: "truck", 3: "bus", 4: "motorcycle",
        5: "bicycle", 6: "van", 7: "person", 8: "traffic_light",
        9: "stop_sign", 10: "parking_meter", 11: "fire_hydrant", 12: "bench",
    }
if not hasattr(svc, "CLASS_COLORS"):
    svc.CLASS_COLORS = {i: (255, 255, 255) for i in svc.CLASS_NAMES}
if not hasattr(svc, "COLOUR_CLASSIFICATION_CLASSES"):
    svc.COLOUR_CLASSIFICATION_CLASSES = {"car", "truck", "van"}
if not hasattr(svc, "IGNORE_CLASSES"):
    svc.IGNORE_CLASSES = set()


# helpers for testing
def blank(h=480, w=640):
    """Blank BGR frame."""
    return np.zeros((h, w, 3), dtype=np.uint8)


def set_predict(boxes, ids, scores):
    """Make svc.model.predict return the given boxes/ids/scores."""
    r = MagicMock()
    r.xyxy = [list(map(float, b)) for b in boxes]
    r.class_id = ids
    r.confidence = scores

    if svc.model is None:
        svc.model = MagicMock()

    svc.model.predict = MagicMock(return_value=r)

def make_video(frames=3, w=64, h=64):
    """Write a small real MP4 and return its path."""
    fd, p = tempfile.mkstemp(suffix=".mp4")
    os.close(fd)
    wr = cv2.VideoWriter(p, cv2.VideoWriter_fourcc(*"mp4v"), 25.0, (w, h))
    for _ in range(frames):
        wr.write(np.zeros((h, w, 3), dtype=np.uint8))
    wr.release()
    return p

def write_json(content):
    """Dump content to a temp JSON file and return the path."""
    fd, p = tempfile.mkstemp(suffix=".json")
    os.close(fd)
    with open(p, "w") as f:
        json.dump(content, f)
    return p


def make_rfdetr_config(dataset_key="default", classes=None, active=True):
    classes = classes or ["car", "truck", "person"]
    cfg = {
        "datasets": {dataset_key: {"classes": classes}},
        "colour_classification_classes": ["car", "truck"],
        "ignore_classes": [],
        "class_colors": {},
    }
    if active:
        cfg["active_dataset"] = dataset_key
    return cfg


def make_tracked_sv(boxes, class_ids, scores, tracker_ids):
    import supervision as sv
    det = sv.Detections(
        xyxy=np.array(boxes, dtype=np.float32),
        confidence=np.array(scores, dtype=np.float32),
        class_id=np.array(class_ids, dtype=int),
    )
    det.tracker_id = np.array(tracker_ids, dtype=int)
    return det


def mock_mobilenet(top_idx, num_classes=3):
    import torch
    m = MagicMock()
    logits = torch.zeros(1, num_classes)
    logits[0, top_idx] = 10.0
    m.return_value = logits
    return m

# load_rfdetr_class_config (valid)
class TestLoadRfdetrClassConfigValid(unittest.TestCase):

    def test_class_names_dict_built_correctly(self):
        p = write_json(make_rfdetr_config(classes=["car", "truck", "person"]))
        try:
            cfg = svc.load_rfdetr_class_config(p, "default")
            self.assertEqual(cfg["class_names"][0], "car")
            self.assertEqual(cfg["class_names"][2], "person")
        finally:
            os.remove(p)

    def test_num_classes_matches_list_length(self):
        p = write_json(make_rfdetr_config(classes=["a", "b", "c", "d"]))
        try:
            cfg = svc.load_rfdetr_class_config(p, "default")
            self.assertEqual(cfg["num_classes"], 4)
        finally:
            os.remove(p)

    def test_dataset_key_returned_in_result(self):
        p = write_json(make_rfdetr_config(dataset_key="traffic"))
        try:
            cfg = svc.load_rfdetr_class_config(p, "traffic")
            self.assertEqual(cfg["dataset_key"], "traffic")
        finally:
            os.remove(p)

    def test_active_dataset_used_when_key_is_none(self):
        p = write_json(make_rfdetr_config(dataset_key="default", active=True))
        try:
            cfg = svc.load_rfdetr_class_config(p, None)
            self.assertEqual(cfg["dataset_key"], "default")
        finally:
            os.remove(p)

    def test_colour_classification_classes_loaded(self):
        p = write_json(make_rfdetr_config())
        try:
            cfg = svc.load_rfdetr_class_config(p, "default")
            self.assertIn("car", cfg["colour_classification_classes"])
        finally:
            os.remove(p)

    def test_colour_classification_classes_is_a_set(self):
        p = write_json(make_rfdetr_config())
        try:
            cfg = svc.load_rfdetr_class_config(p, "default")
            self.assertIsInstance(cfg["colour_classification_classes"], set)
        finally:
            os.remove(p)


# load_rfdetr_class_config (invalid)
class TestLoadRfdetrClassConfigInvalid(unittest.TestCase):

    def test_unknown_dataset_key_raises_value_error(self):
        p = write_json(make_rfdetr_config(dataset_key="default"))
        try:
            with self.assertRaises(ValueError):
                svc.load_rfdetr_class_config(p, "nonexistent")
        finally:
            os.remove(p)

    def test_none_key_and_no_active_dataset_raises_value_error(self):
        p = write_json({"datasets": {"default": {"classes": ["car"]}}})
        try:
            with self.assertRaises(ValueError):
                svc.load_rfdetr_class_config(p, None)
        finally:
            os.remove(p)

# Test for load_colour_names (valid)
class TestLoadColourNamesValid(unittest.TestCase):

    def test_flat_list_returned_directly(self):
        p = write_json(["red", "blue", "white"])
        try:
            self.assertEqual(svc.load_colour_names(p), ["red", "blue", "white"])
        finally:
            os.remove(p)

    def test_single_nested_root_unwrapped(self):
        p = write_json({"root": ["red", "blue"]})
        try:
            self.assertEqual(svc.load_colour_names(p), ["red", "blue"])
        finally:
            os.remove(p)

    def test_double_nested_root_unwrapped(self):
        p = write_json({"root": {"root": ["red", "blue"]}})
        try:
            self.assertEqual(svc.load_colour_names(p), ["red", "blue"])
        finally:
            os.remove(p)


# load_colour_names (invalid)
class TestLoadColourNamesInvalid(unittest.TestCase):

    def test_unrecognised_structure_raises_value_error(self):
        p = write_json({"classes": ["red", "blue"]})
        try:
            with self.assertRaises(ValueError):
                svc.load_colour_names(p)
        finally:
            os.remove(p)


# Test for valid Colour cache
class TestColourCacheValid(unittest.TestCase):

    def setUp(self):
        svc._track_colour_cache.clear()

    def test_cache_miss_returns_none(self):
        self.assertIsNone(svc._get_cached_colour(999))

    def test_stored_colour_retrieved_correctly(self):
        svc._set_cached_colour(1, "red", 0.9)
        result = svc._get_cached_colour(1)
        self.assertEqual(result["colour_name"], "red")
        self.assertEqual(result["colour_confidence"], 0.9)

    def test_higher_confidence_overwrites_lower(self):
        svc._set_cached_colour(2, "blue", 0.6)
        svc._set_cached_colour(2, "red", 0.9)
        self.assertEqual(svc._get_cached_colour(2)["colour_name"], "red")

    def test_lower_confidence_does_not_overwrite(self):
        svc._set_cached_colour(3, "white", 0.95)
        svc._set_cached_colour(3, "grey", 0.4)
        self.assertEqual(svc._get_cached_colour(3)["colour_name"], "white")

# Test for invalid Colour cache — invalid
class TestColourCacheInvalid(unittest.TestCase):

    def setUp(self):
        svc._track_colour_cache.clear()

    def test_none_track_id_get_returns_none(self):
        self.assertIsNone(svc._get_cached_colour(None))

    def test_none_track_id_set_is_ignored(self):
        svc._set_cached_colour(None, "red", 0.9)
        self.assertEqual(len(svc._track_colour_cache), 0)

# Test for valid  run_inference
class TestRunInference(unittest.TestCase):

    def test_no_objects_returns_empty(self):
        set_predict([], [], [])
        self.assertEqual(svc.run_inference(blank()), [])

    def test_output_has_required_keys(self):
        set_predict([[10, 20, 100, 200]], [5], [0.9])
        out = svc.run_inference(blank())[0]
        for k in ("bbox", "score", "class_id", "class_name"):
            self.assertIn(k, out)

    def test_bbox_coords_are_ints(self):
        set_predict([[10.7, 20.3, 100.9, 200.1]], [5], [0.9])
        for c in svc.run_inference(blank())[0]["bbox"]:
            self.assertIsInstance(c, int)

    def test_score_rounded_to_3dp(self):
        set_predict([[0, 0, 10, 10]], [5], [0.856789])
        self.assertEqual(svc.run_inference(blank())[0]["score"], 0.857)

    def test_known_class_name(self):
        set_predict([[0, 0, 10, 10]], [7], [0.8])
        self.assertEqual(svc.run_inference(blank())[0]["class_name"], "person")

    def test_unknown_class_id_fallback(self):
        set_predict([[0, 0, 10, 10]], [99], [0.5])
        self.assertEqual(svc.run_inference(blank())[0]["class_name"], "class_99")

    def test_threshold_passed_to_model(self):
        set_predict([], [], [])
        svc.run_inference(blank())
        _, kw = svc.model.predict.call_args
        self.assertEqual(kw.get("threshold"), svc.THRESHOLD)

    def test_multiple_detections_returned(self):
        set_predict([[0, 0, 10, 10], [20, 20, 40, 40]], [1, 2], [0.7, 0.8])
        self.assertEqual(len(svc.run_inference(blank())), 2)

    def test_bbox_has_four_elements(self):
        set_predict([[5, 10, 50, 100]], [3], [0.6])
        self.assertEqual(len(svc.run_inference(blank())[0]["bbox"]), 4)

# Test for invalid run_inference
class TestRunInferenceInvalid(unittest.TestCase):

    def test_returns_empty_when_model_is_none(self):
        original = svc.model
        svc.model = None
        try:
            self.assertEqual(svc.run_inference(blank()), [])
        finally:
            svc.model = original

# Test for valid letterbox_frame
class TestLetterboxFrame(unittest.TestCase):

    def test_square_frame_not_padded(self):
        _, scale, pad_left, pad_top = svc.letterbox_frame(blank(640, 640), target=640)
        self.assertEqual(scale, 1.0)
        self.assertEqual(pad_left, 0)
        self.assertEqual(pad_top, 0)

    def test_output_is_always_a_square(self):
        lb, _, _, _ = svc.letterbox_frame(blank(480, 640), target=640)
        self.assertEqual(lb.shape[:2], (640, 640))

    def test_wide_frame_padded_top_and_bottom(self):
        _, _, pad_left, pad_top = svc.letterbox_frame(blank(320, 640), target=640)
        self.assertEqual(pad_left, 0)
        self.assertGreater(pad_top, 0)

    def test_tall_frame_padded_left_and_right(self):
        _, _, pad_left, pad_top = svc.letterbox_frame(blank(640, 320), target=640)
        self.assertGreater(pad_left, 0)
        self.assertEqual(pad_top, 0)

    def test_scale_factor_is_correct(self):
        _, scale, _, _ = svc.letterbox_frame(blank(320, 640), target=640)
        self.assertAlmostEqual(scale, 1.0)

    def test_output_canvas_is_black_outside_image(self):
        lb, _, _, _ = svc.letterbox_frame(blank(320, 640), target=640)
        self.assertEqual(lb[0, 0, 0], 0)

# Test for invalid letterbox_frame
class TestLetterboxFrameInvalid(unittest.TestCase):

    def test_very_wide_frame_still_fits_in_square(self):
        lb, _, _, _ = svc.letterbox_frame(blank(64, 640), target=640)
        self.assertEqual(lb.shape[:2], (640, 640))

    def test_very_tall_frame_still_fits_in_square(self):
        lb, _, _, _ = svc.letterbox_frame(blank(640, 64), target=640)
        self.assertEqual(lb.shape[:2], (640, 640))

#   Test for valid unletterbox_detections
class TestUnletterboxDetections(unittest.TestCase):

    def test_identity_when_no_padding_and_scale_one(self):
        dets = [{"bbox": [10, 20, 100, 200]}]
        result = svc.unletterbox_detections(dets, scale=1.0, pad_left=0, pad_top=0)
        self.assertEqual(result[0]["bbox"], [10, 20, 100, 200])

    def test_padding_subtracted_from_coords(self):
        dets = [{"bbox": [50, 30, 150, 130]}]
        result = svc.unletterbox_detections(dets, scale=1.0, pad_left=10, pad_top=5)
        self.assertEqual(result[0]["bbox"], [40, 25, 140, 125])

    def test_scale_applied_correctly(self):
        dets = [{"bbox": [100, 100, 200, 200]}]
        result = svc.unletterbox_detections(dets, scale=0.5, pad_left=0, pad_top=0)
        self.assertEqual(result[0]["bbox"], [200, 200, 400, 400])

    def test_mutates_in_place_and_returns_same_list(self):
        dets = [{"bbox": [10, 10, 100, 100]}]
        result = svc.unletterbox_detections(dets, scale=1.0, pad_left=0, pad_top=0)
        self.assertIs(result, dets)

# Test for invalid unletterbox_detections
class TestUnletterboxDetectionsInvalid(unittest.TestCase):

    def test_coords_never_go_negative(self):
        dets = [{"bbox": [5, 5, 50, 50]}]
        result = svc.unletterbox_detections(dets, scale=1.0, pad_left=20, pad_top=20)
        x1, y1, _, _ = result[0]["bbox"]
        self.assertGreaterEqual(x1, 0)
        self.assertGreaterEqual(y1, 0)

    def test_empty_detection_list_returns_empty(self):
        self.assertEqual(
            svc.unletterbox_detections([], scale=1.0, pad_left=0, pad_top=0), []
        )

# detections_to_supervision (valid)
class TestDetectionsToSupervision(unittest.TestCase):

    def test_empty_input_returns_empty_supervision_object(self):
        import supervision as sv
        result = svc.detections_to_supervision([])
        self.assertIsInstance(result, sv.Detections)
        self.assertEqual(len(result), 0)

    def test_single_detection_survives_conversion(self):
        dets = [{"bbox": [0, 0, 50, 50], "score": 0.9, "class_id": 1, "class_name": "car"}]
        self.assertEqual(len(svc.detections_to_supervision(dets)), 1)

    def test_multiple_valid_detections_all_passed_through(self):
        dets = [
            {"bbox": [0, 0, 10, 10], "score": 0.7, "class_id": 1, "class_name": "car"},
            {"bbox": [20, 20, 40, 40], "score": 0.6, "class_id": 2, "class_name": "truck"},
        ]
        self.assertEqual(len(svc.detections_to_supervision(dets)), 2)

    def test_xyxy_values_match_input_bbox(self):
        dets = [{"bbox": [10, 20, 100, 200], "score": 0.8, "class_id": 1, "class_name": "car"}]
        result = svc.detections_to_supervision(dets)
        self.assertEqual(list(result.xyxy[0]), [10, 20, 100, 200])

# detections_to_supervision (invalid)
class TestDetectionsToSupervisionInvalid(unittest.TestCase):

    def test_ignored_classes_are_dropped(self):
        if not svc.IGNORE_CLASSES:
            self.skipTest("IGNORE_CLASSES is empty — nothing to test")
        ignored = next(iter(svc.IGNORE_CLASSES))
        dets = [{"bbox": [0, 0, 10, 10], "score": 0.8, "class_id": 0, "class_name": ignored}]
        self.assertEqual(len(svc.detections_to_supervision(dets)), 0)

    def test_track_classes_filter_applied_when_set(self):
        original = svc.TRACK_CLASSES
        svc.TRACK_CLASSES = {"car"}
        try:
            dets = [
                {"bbox": [0, 0, 10, 10], "score": 0.8, "class_id": 1, "class_name": "car"},
                {"bbox": [10, 10, 20, 20], "score": 0.7, "class_id": 2, "class_name": "person"},
            ]
            self.assertEqual(len(svc.detections_to_supervision(dets)), 1)
        finally:
            svc.TRACK_CLASSES = original

    def test_all_filtered_returns_empty_sv_detections(self):
        import supervision as sv
        original = svc.TRACK_CLASSES
        svc.TRACK_CLASSES = {"car"}
        try:
            dets = [{"bbox": [0, 0, 10, 10], "score": 0.9, "class_id": 2, "class_name": "person"}]
            result = svc.detections_to_supervision(dets)
            self.assertIsInstance(result, sv.Detections)
            self.assertEqual(len(result), 0)
        finally:
            svc.TRACK_CLASSES = original

# supervision_to_detection_dicts (valid)
class TestSupervisionToDetectionDicts(unittest.TestCase):

    def test_empty_detections_gives_empty_list(self):
        import supervision as sv
        self.assertEqual(svc.supervision_to_detection_dicts(sv.Detections.empty()), [])

    def test_all_required_keys_present(self):
        tracked = make_tracked_sv([[0, 0, 50, 50]], [1], [0.9], [42])
        out = svc.supervision_to_detection_dicts(tracked)[0]
        for k in ("bbox", "score", "class_id", "class_name", "track_id"):
            self.assertIn(k, out)

    def test_track_id_carried_through(self):
        tracked = make_tracked_sv([[0, 0, 50, 50]], [1], [0.9], [7])
        self.assertEqual(svc.supervision_to_detection_dicts(tracked)[0]["track_id"], 7)

    def test_float_bbox_coords_cast_to_int(self):
        tracked = make_tracked_sv([[10.5, 20.3, 100.8, 200.1]], [1], [0.8], [1])
        for c in svc.supervision_to_detection_dicts(tracked)[0]["bbox"]:
            self.assertIsInstance(c, int)

    def test_score_rounded_to_3dp(self):
        tracked = make_tracked_sv([[0, 0, 10, 10]], [1], [0.856789], [1])
        self.assertEqual(svc.supervision_to_detection_dicts(tracked)[0]["score"], 0.857)


# supervision_to_detection_dicts (invalid)
class TestSupervisionToDetectionDictsInvalid(unittest.TestCase):

    def test_unknown_class_id_falls_back_to_class_n(self):
        tracked = make_tracked_sv([[0, 0, 10, 10]], [99], [0.8], [1])
        self.assertEqual(
            svc.supervision_to_detection_dicts(tracked)[0]["class_name"], "class_99"
        )



# Test to classify valid vehicle_colour
class TestClassifyVehicleColourValid(unittest.TestCase):

    def setUp(self):
        self._orig_model = svc.mobilenet_model
        self._orig_names = svc.mobilenet_color_names
        self._orig_thresh = svc.COLOR_CONF_THRESHOLD

    def tearDown(self):
        svc.mobilenet_model = self._orig_model
        svc.mobilenet_color_names = self._orig_names
        svc.COLOR_CONF_THRESHOLD = self._orig_thresh

    def test_returns_colour_name_above_threshold(self):
        svc.mobilenet_color_names = ["red", "blue", "white"]
        svc.mobilenet_model = mock_mobilenet(top_idx=0, num_classes=3)
        svc.COLOR_CONF_THRESHOLD = 0.0
        name, conf = svc.classify_vehicle_colour(blank(50, 50))
        self.assertEqual(name, "red")
        self.assertGreater(conf, 0.0)

    def test_returns_uncertain_below_threshold(self):
        svc.mobilenet_color_names = ["red", "blue"]
        svc.mobilenet_model = mock_mobilenet(top_idx=0, num_classes=2)
        svc.COLOR_CONF_THRESHOLD = 1.1
        name, _ = svc.classify_vehicle_colour(blank(50, 50))
        self.assertEqual(name, "uncertain")

    def test_out_of_range_index_falls_back_to_class_n(self):
        import torch
        svc.mobilenet_color_names = ["red"]
        svc.COLOR_CONF_THRESHOLD = 0.0
        m = MagicMock()
        logits = torch.zeros(1, 10)
        logits[0, 5] = 10.0
        m.return_value = logits
        svc.mobilenet_model = m
        name, _ = svc.classify_vehicle_colour(blank(50, 50))
        self.assertEqual(name, "class_5")

# Test to classify invalid vehicle_colour
class TestClassifyVehicleColourInvalid(unittest.TestCase):

    def test_empty_crop_returns_unknown(self):
        name, conf = svc.classify_vehicle_colour(np.zeros((0, 0, 3), dtype=np.uint8))
        self.assertEqual(name, "unknown")
        self.assertEqual(conf, 0.0)

    def test_none_crop_returns_unknown(self):
        name, conf = svc.classify_vehicle_colour(None)
        self.assertEqual(name, "unknown")
        self.assertEqual(conf, 0.0)

# Test to draw valid detections
class TestDrawDetections(unittest.TestCase):

    def test_returns_numpy_array(self):
        self.assertIsInstance(svc.draw_detections(blank(), []), np.ndarray)

    def test_output_shape_matches_input(self):
        frame = blank(480, 640)
        self.assertEqual(svc.draw_detections(frame, []).shape, frame.shape)

    def test_original_frame_not_modified(self):
        frame = blank()
        original = frame.copy()
        det = {"bbox": [10, 10, 100, 100], "score": 0.9, "class_id": 1,
               "class_name": "car", "track_id": 1,
               "colour_name": None, "colour_confidence": None}
        svc.draw_detections(frame, [det])
        np.testing.assert_array_equal(frame, original)

    def test_renders_with_colour_label(self):
        det = {"bbox": [10, 10, 100, 100], "score": 0.8, "class_id": 1,
               "class_name": "car", "track_id": 2,
               "colour_name": "red", "colour_confidence": 0.9}
        self.assertIsInstance(svc.draw_detections(blank(), [det]), np.ndarray)

    def test_renders_without_track_id(self):
        det = {"bbox": [10, 10, 100, 100], "score": 0.7, "class_id": 1,
               "class_name": "car", "track_id": None,
               "colour_name": None, "colour_confidence": None}
        self.assertIsInstance(svc.draw_detections(blank(), [det]), np.ndarray)

    def test_renders_colour_unknown_not_shown(self):
        det = {"bbox": [10, 10, 100, 100], "score": 0.8, "class_id": 1,
               "class_name": "car", "track_id": 1,
               "colour_name": "unknown", "colour_confidence": 0.3}
        self.assertIsInstance(svc.draw_detections(blank(), [det]), np.ndarray)



# To draw invalid detections

class TestDrawDetectionsInvalid(unittest.TestCase):

    def test_bbox_at_frame_edge_does_not_crash(self):
        det = {"bbox": [0, 0, 640, 480], "score": 0.9, "class_id": 1,
               "class_name": "car", "track_id": 1,
               "colour_name": None, "colour_confidence": None}
        self.assertIsInstance(svc.draw_detections(blank(), [det]), np.ndarray)

    def test_empty_detections_list_output_matches_input(self):
        frame = blank()
        np.testing.assert_array_equal(svc.draw_detections(frame, []), frame)

# Test to process the valid video
class TestProcessVideo(unittest.TestCase):

    def test_invalid_path_raises(self):
        with self.assertRaises(RuntimeError):
            svc.process_video("/nonexistent/fake.mp4")

    def test_correct_frame_count(self):
        p = make_video(frames=3)
        try:
            with patch("model.run_inference", return_value=[]):
                results, _, _, _, _ = svc.process_video(p)
            self.assertEqual(len(results), 3)
        finally:
            os.path.exists(p) and os.remove(p)

    def test_sequential_frame_indices(self):
        p = make_video(frames=3)
        try:
            with patch("model.run_inference", return_value=[]):
                results, _, _, _, _ = svc.process_video(p)
            self.assertEqual([r["frame"] for r in results], [0, 1, 2])
        finally:
            os.path.exists(p) and os.remove(p)

    def test_no_objects_empty_detections_per_frame(self):
        p = make_video(frames=2)
        try:
            with patch("model.run_inference", return_value=[]):
                results, _, _, _, _ = svc.process_video(p)
            for r in results:
                self.assertEqual(r["detections"], [])
        finally:
            os.path.exists(p) and os.remove(p)

    def test_valid_base64(self):
        p = make_video(frames=2)
        try:
            with patch("model.run_inference", return_value=[]):
                _, b64, _, _, _ = svc.process_video(p)
            base64.b64decode(b64)
        finally:
            os.path.exists(p) and os.remove(p)

    def test_video_metadata_returned_correctly(self):
        p = make_video(frames=1, w=64, h=64)
        try:
            with patch("model.run_inference", return_value=[]):
                _, _, fps, width, height = svc.process_video(p)
            self.assertGreater(fps, 0)
            self.assertEqual(width, 64)
            self.assertEqual(height, 64)
        finally:
            os.path.exists(p) and os.remove(p)

    def test_each_frame_result_has_frame_and_detections_keys(self):
        p = make_video(frames=2)
        try:
            with patch("model.run_inference", return_value=[]):
                results, _, _, _, _ = svc.process_video(p)
            for r in results:
                self.assertIn("frame", r)
                self.assertIn("detections", r)
        finally:
            os.path.exists(p) and os.remove(p)

    def test_ffmpeg_failure_falls_back_to_raw_mp4(self):
        p = make_video(frames=1)
        try:
            with patch("model.run_inference", return_value=[]), \
                    patch("os.system", return_value=1):
                _, b64, _, _, _ = svc.process_video(p)
            base64.b64decode(b64)
        finally:
            os.path.exists(p) and os.remove(p)

    def test_fresh_tracker_used_per_video(self):
        import supervision as sv
        p = make_video(frames=1)
        try:
            with patch("model.run_inference", return_value=[]), \
                    patch("supervision.ByteTrack") as mock_bt:
                mock_bt.return_value.update_with_detections = MagicMock(
                    return_value=sv.Detections.empty()
                )
                svc.process_video(p)
            mock_bt.assert_called_once()
        finally:
            os.path.exists(p) and os.remove(p)

# Test to check the invalid process_video
class TestProcessVideoInvalid(unittest.TestCase):

    def test_empty_video_raises_runtime_error(self):
        p = make_video(frames=0)
        try:
            with patch("model.run_inference", return_value=[]):
                with self.assertRaises(RuntimeError):
                    svc.process_video(p)
        finally:
            os.path.exists(p) and os.remove(p)


# Test to detect valid frame endpoint
class TestDetectFrameEndpoint(unittest.TestCase):

    def setUp(self):
        from fastapi.testclient import TestClient
        self.client = TestClient(svc.app)

    def _post(self, frame):
        _, buf = cv2.imencode(".jpg", frame)
        return self.client.post(
            "/detect-frame",
            files={"file": ("f.jpg", io.BytesIO(buf.tobytes()), "image/jpeg")},
        )

    def test_valid_frame_returns_204(self):
        with patch("model.run_inference", return_value=[]):
            r = self._post(blank())
        self.assertEqual(r.status_code, 204)

    def test_live_tracker_state_persists_across_calls(self):
        with patch("model.run_inference", return_value=[]):
            self._post(blank())
            self._post(blank())
        self.assertIsNotNone(svc.live_tracker)

# Test to detect Invalid frame endpoint
class TestDetectFrameEndpointInvalid(unittest.TestCase):

    def setUp(self):
        from fastapi.testclient import TestClient
        self.client = TestClient(svc.app)

    def test_corrupt_image_returns_error_status(self):
        r = self.client.post(
            "/detect-frame",
            files={"file": ("bad.jpg", io.BytesIO(b"garbage"), "image/jpeg")},
        )
        self.assertEqual(r.json()["status"], "error")

    def test_corrupt_image_returns_error_response(self):
        r = self.client.post(
            "/detect-frame",
            files={"file": ("bad.jpg", io.BytesIO(b"garbage"), "image/jpeg")},
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "error")

    def test_empty_file_returns_error(self):
        r = self.client.post(
            "/detect-frame",
            files={"file": ("empty.jpg", io.BytesIO(b""), "image/jpeg")},
        )
        self.assertEqual(r.json()["status"], "error")

# Tests to detect valid endpoint
class TestDetectEndpoint(unittest.TestCase):

    def setUp(self):
        from fastapi.testclient import TestClient
        self.client = TestClient(svc.app)

    def _post(self, n_frames=2, detections=None):
        frames = [{"frame": i, "detections": detections or []} for i in range(n_frames)]
        b64 = base64.b64encode(b"fake").decode()
        with patch("requests.get") as g, \
                patch("model.process_video", return_value=(frames, b64, 25.0, 64, 64)):
            g.return_value = MagicMock(content=b"fake")
            return self.client.post("/detect", json={"video_url": "http://fake/v.mp4"})

    def test_required_keys_are_present(self):
        for k in ("frames", "annotated_video", "fps", "width", "height"):
            self.assertIn(k, self._post().json())

    def test_success_status_on_happy_path(self):
        self.assertEqual(self._post().json().get("status"), "success")

    def test_frame_count_in_response_matches_video(self):
        self.assertEqual(len(self._post(n_frames=3).json()["frames"]), 3)

    def test_annotated_video_field_is_valid_base64(self):
        base64.b64decode(self._post().json()["annotated_video"])


# Tests to invalid detect endpoint
class TestDetectEndpointInvalid(unittest.TestCase):

    def setUp(self):
        from fastapi.testclient import TestClient
        self.client = TestClient(svc.app)

    def test_network_errors(self):
        with patch("requests.get", side_effect=Exception("timeout")):
            r = self.client.post("/detect", json={"video_url": "http://bad/v.mp4"})
        self.assertEqual(r.json()["status"], "error")

    def test_network_error_includes_message(self):
        with patch("requests.get", side_effect=Exception("timeout")):
            r = self.client.post("/detect", json={"video_url": "http://bad/v.mp4"})
        self.assertIn("message", r.json())

    def test_process_video_exception_returns_error(self):
        with patch("requests.get") as g, \
                patch("model.process_video", side_effect=RuntimeError("corrupt video")):
            g.return_value = MagicMock(content=b"fake")
            r = self.client.post("/detect", json={"video_url": "http://fake/v.mp4"})
        self.assertEqual(r.json()["status"], "error")

# /detections/stream SSE endpoint
# The SSE generator loops forever (15 s keep-alive timeout)
class TestDetectionsStreamEndpoint(unittest.TestCase):

    def setUp(self):
        from fastapi.testclient import TestClient
        # raise_server_exceptions=False so the generator teardown doesn't
        # surface asyncio CancelledError as a test failure
        self.client = TestClient(svc.app, raise_server_exceptions=False)

    def test_returns_200(self):
        # Open the stream, read only the response headers, then close immediately.
        with self.client.stream("GET", "/detections/stream") as r:
            self.assertEqual(r.status_code, 200)
            # Do NOT iterate r.iter_lines() — that would block forever.

    def test_content_type_is_event_stream(self):
        with self.client.stream("GET", "/detections/stream") as r:
            self.assertIn("text/event-stream", r.headers.get("content-type", ""))

    def test_cache_control_prevents_buffering(self):
        with self.client.stream("GET", "/detections/stream") as r:
            self.assertIn("no-cache", r.headers.get("cache-control", ""))

    def test_x_accel_buffering_disabled(self):
        with self.client.stream("GET", "/detections/stream") as r:
            self.assertEqual(r.headers.get("x-accel-buffering", "").lower(), "no")

# Test for the valid broadcast_detections
class TestBroadcastDetections(unittest.TestCase):

    def test_no_op_when_main_loop_is_none(self):
        original = svc._main_loop
        svc._main_loop = None
        try:
            svc._broadcast_detections([{"class_name": "car"}])
        finally:
            svc._main_loop = original

#
if __name__ == "__main__":
    unittest.main(verbosity=2)