//! Numbers as TJAParser reads them (`TjaNumber.cs`, `TjaTime.cs`) and the .NET behaviours they
//! lean on: `double.Parse` with `NumberStyles.Float`, `Math.Round`, and the `R` format.

/// .NET `double.TryParse(text, NumberStyles.Float, InvariantCulture)`: leading and trailing
/// white space, a sign, digits with a decimal point, an exponent; `Infinity` and `NaN` by name.
pub fn parse_double(text: &str) -> Option<f64> {
    let text = text.trim_matches(|c: char| matches!(c, '\u{9}'..='\u{D}' | ' '));
    if text.is_empty() {
        return None;
    }
    let (sign, body) = match text.as_bytes()[0] {
        b'-' => (-1.0, &text[1..]),
        b'+' => (1.0, &text[1..]),
        _ => (1.0, text),
    };
    if body.eq_ignore_ascii_case("infinity") {
        return Some(sign * f64::INFINITY);
    }
    if text.eq_ignore_ascii_case("nan") {
        return Some(f64::NAN);
    }
    if !text.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.' | b'e' | b'E')) {
        return None;
    }
    text.parse::<f64>().ok()
}

/// .NET `int.TryParse(text)` (`NumberStyles.Integer`).
pub fn parse_int(text: &str) -> Option<i32> {
    let text = text.trim_matches(|c: char| matches!(c, '\u{9}'..='\u{D}' | ' '));
    if text.is_empty() || !text.bytes().enumerate().all(|(i, b)| b.is_ascii_digit() || (i == 0 && matches!(b, b'+' | b'-'))) {
        return None;
    }
    text.parse::<i32>().ok()
}

/// `TjaNumber.Normalize`: a trailing comma is dropped and a comma inside is a decimal point.
pub fn normalize(value: &str) -> String {
    value.trim().trim_end_matches([',', ' ']).replace(',', ".")
}

/// `TjaNumber.TryParse`.
pub fn tja_number(value: &str) -> Option<f64> {
    parse_double(&normalize(value))
}

/// .NET `Math.Round(value, digits)`: to even, by scaling with a power of ten.
pub fn round_digits(value: f64, digits: i32) -> f64 {
    if value.abs() < 1e16 {
        let power = 10f64.powi(digits);
        (value * power).round_ties_even() / power
    } else {
        value
    }
}

/// `TjaTime`: chart times are seconds on a grid of a thousandth of a millisecond.
pub mod time {
    use super::round_digits;

    /// A chart time from milliseconds: the nearest point of the grid, halves away from zero.
    pub fn on_grid(ms: f64) -> f64 {
        (ms * 1000.0).round() / 1e6
    }

    /// A chart time in milliseconds, exact to the grid.
    pub fn millis(seconds: f64) -> f64 {
        (seconds * 1e6).round() / 1000.0
    }

    /// A time in whole milliseconds, cut toward zero.
    pub fn ms(seconds: f64) -> i64 {
        round_digits(seconds * 1000.0, 6).trunc() as i64
    }
}

/// .NET `double.ToString("R", InvariantCulture)` (.NET Core 3.0 and later): the shortest digits
/// that read back to the same double; scientific (`1E+17`, `1E-05`) when the decimal exponent
/// is 17 or more, or below -4 (checked against .NET 10). Callers handle NaN, infinities and zero themselves.
pub fn format_r(value: f64) -> String {
    let scientific = format!("{:e}", value);
    let (mantissa, exponent) = scientific.split_once('e').expect("LowerExp always writes an exponent");
    let exponent: i32 = exponent.parse().expect("exponent");
    let (negative, mantissa) = match mantissa.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, mantissa),
    };
    let digits: String = mantissa.chars().filter(|c| *c != '.').collect();
    let mut out = String::new();
    if negative {
        out.push('-');
    }
    if exponent >= 17 || exponent < -4 {
        out.push_str(&digits[..1]);
        if digits.len() > 1 {
            out.push('.');
            out.push_str(&digits[1..]);
        }
        out.push('E');
        out.push(if exponent < 0 { '-' } else { '+' });
        out.push_str(&format!("{:02}", exponent.abs()));
    } else if exponent < 0 {
        out.push_str("0.");
        for _ in 0..(-exponent - 1) {
            out.push('0');
        }
        out.push_str(&digits);
    } else {
        let whole = exponent as usize + 1;
        if digits.len() <= whole {
            out.push_str(&digits);
            for _ in digits.len()..whole {
                out.push('0');
            }
        } else {
            out.push_str(&digits[..whole]);
            out.push('.');
            out.push_str(&digits[whole..]);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_like_dotnet() {
        assert_eq!(format_r(1.5), "1.5");
        assert_eq!(format_r(120.0), "120");
        assert_eq!(format_r(-0.375), "-0.375");
        assert_eq!(format_r(0.0001), "0.0001");
        assert_eq!(format_r(0.00001), "1E-05");
        assert_eq!(format_r(1e15), "1000000000000000");
        assert_eq!(format_r(1.5e16), "15000000000000000");
        assert_eq!(format_r(1e17), "1E+17");
        assert_eq!(format_r(1.2345e-5), "1.2345E-05");
        assert_eq!(format_r(-2.5e20), "-2.5E+20");
        assert_eq!(format_r(999999999999999.9), "999999999999999.9");
        assert_eq!(format_r(123456789012345.0), "123456789012345");
        assert_eq!(format_r(1.2345678901234568e17), "1.2345678901234568E+17");
        assert_eq!(format_r(0.1 + 0.2), "0.30000000000000004");
    }

    #[test]
    fn reads_numbers_like_dotnet() {
        assert_eq!(tja_number("120,5"), Some(120.5));
        assert_eq!(tja_number(" 120, "), Some(120.0));
        assert_eq!(parse_double("inf"), None);
        assert_eq!(parse_double("-Infinity"), Some(f64::NEG_INFINITY));
        assert_eq!(parse_double("1e"), None);
        assert_eq!(parse_double(".5"), Some(0.5));
        assert_eq!(time::ms(1.9999999999), 2000);
        assert_eq!(time::ms(-0.0005), 0);
    }
}
