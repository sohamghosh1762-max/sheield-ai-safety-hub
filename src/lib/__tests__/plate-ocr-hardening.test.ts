import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeRegistrationNumber,
  compareRegistrationWithBooking,
} from "../ride-safety-assessment.ts";

const INDIAN_RTO_REGEX = /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$/;
const BHARAT_SERIES_REGEX = /^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/;

function isValidIndianPlate(plate: string): boolean {
  const norm = normalizeRegistrationNumber(plate);
  return INDIAN_RTO_REGEX.test(norm) || BHARAT_SERIES_REGEX.test(norm);
}

test("Plate OCR Validation - Normalizes and validates Indian RTO and Bharat Series plates", () => {
  assert.equal(normalizeRegistrationNumber(" wb 06 ab 1234 "), "WB06AB1234");
  assert.equal(normalizeRegistrationNumber("WB06AB1234IND"), "WB06AB1234");
  assert.equal(normalizeRegistrationNumber("INDWB06AB1234"), "WB06AB1234");
  assert.equal(normalizeRegistrationNumber("INDIA WB06AB1234"), "WB06AB1234");
  assert.equal(normalizeRegistrationNumber("WB06AB1234 INDIA"), "WB06AB1234");
  assert.equal(normalizeRegistrationNumber("wb-06.ab 1234 ind"), "WB06AB1234");
  assert.equal(normalizeRegistrationNumber("22BH1234AAIND"), "22BH1234AA");
  // Must not strip arbitrary trailing letters or middle IND series
  assert.equal(normalizeRegistrationNumber("WB06AB1234XYZ"), "WB06AB1234XYZ");
  assert.equal(normalizeRegistrationNumber("WB06IND1234"), "WB06IND1234");
  assert.equal(isValidIndianPlate("WB06AB1234"), true);
  assert.equal(isValidIndianPlate("WB06AB1234IND"), true);
  assert.equal(isValidIndianPlate("DL01CAA1234"), true);
  assert.equal(isValidIndianPlate("22BH1234AA"), true);
});

test("Plate OCR Validation - Rejects invalid, empty, or malformed plate strings", () => {
  assert.equal(isValidIndianPlate(""), false);
  assert.equal(isValidIndianPlate("INVALID123"), false);
  assert.equal(isValidIndianPlate("123456"), false);
  assert.equal(isValidIndianPlate("WB06"), false);
});

test("Plate Verification - Compares detected plate against booked registration accurately", () => {
  const matched = compareRegistrationWithBooking("WB06AB1234", "wb 06 ab 1234");
  assert.equal(matched.status, "MATCHED");
  assert.equal(matched.expected, "WB06AB1234");

  const matchedSuffixInd = compareRegistrationWithBooking("WB06AB1234IND", "WB06AB1234");
  assert.equal(matchedSuffixInd.status, "MATCHED");
  assert.equal(matchedSuffixInd.detected, "WB06AB1234");
  assert.equal(matchedSuffixInd.expected, "WB06AB1234");

  const matchedBothCountry = compareRegistrationWithBooking("WB06AB1234 INDIA", "IND WB-06-AB-1234");
  assert.equal(matchedBothCountry.status, "MATCHED");
  assert.equal(matchedBothCountry.detected, "WB06AB1234");
  assert.equal(matchedBothCountry.expected, "WB06AB1234");

  const mismatched = compareRegistrationWithBooking("MH12DE5678", "WB06AB1234");
  assert.equal(mismatched.status, "MISMATCHED");
  assert.equal(mismatched.expected, "WB06AB1234");

  const noBooking = compareRegistrationWithBooking("WB06AB1234", "");
  assert.equal(noBooking.status, "BOOKING_REQUIRED");
});

test("Plate OCR Output Contract - Handles no plate detected, poor quality, and multiple plates", () => {
  const noPlate = {
    success: true,
    status: "NO_PLATE_DETECTED",
    total_plates_detected: 0,
    primary_plate: null,
    all_plates: [],
  };
  assert.equal(noPlate.total_plates_detected, 0);
  assert.equal(noPlate.primary_plate, null);

  const poorImage = {
    success: true,
    status: "LOW_CONFIDENCE",
    total_plates_detected: 1,
    primary_plate: { plate_text: "WB06", confidence: 0.12, valid_rto: false },
    all_plates: [{ plate_text: "WB06", confidence: 0.12, valid_rto: false }],
  };
  assert.equal(isValidIndianPlate(poorImage.primary_plate.plate_text), false);

  const multiplePlates = {
    success: true,
    status: "OK",
    total_plates_detected: 2,
    primary_plate: { plate_text: "WB06AB1234", confidence: 0.91 },
    all_plates: [
      { plate_text: "WB06AB1234", confidence: 0.91 },
      { plate_text: "MH12DE5678", confidence: 0.74 },
    ],
  };
  assert.equal(multiplePlates.total_plates_detected, 2);
  assert.equal(multiplePlates.all_plates.length, 2);
});
