//! `rules/` is plain Rust: nothing from Anchor, Solana or MagicBlock, and nothing from
//! the rest of this crate.
use std::{fs, path::Path};

const FORBIDDEN: [&str; 9] = [
    "anchor",
    "solana",
    "ephemeral",
    "magicblock",
    "hydra",
    "session_keys",
    "pubkey",
    "crate::",
    "super::super",
];

#[test]
fn rules_import_nothing_from_the_chain() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/rules");
    let mut files = 0;
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        assert!(path.is_file(), "check subfolders too: {path:?}");
        files += 1;
        for (n, line) in fs::read_to_string(&path).unwrap().lines().enumerate() {
            let code = line.split("//").next().unwrap().to_lowercase();
            for word in FORBIDDEN {
                assert!(!code.contains(word), "{path:?}:{}: {line}", n + 1);
            }
        }
    }
    assert!(files >= 6);
}
