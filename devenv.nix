{
  pkgs,
  inputs,
  ...
}:

let
  # Node from nixos-unstable: devenv-nixpkgs' rolling had 26.14.0, behind two security
  # releases and pi-roam's minimum (26.15.1). Everything else stays on rolling, whose
  # hooks build. Back to `pkgs.nodejs_26` once rolling catches up.
  unstable = import inputs.nixpkgs-unstable { inherit (pkgs.stdenv.hostPlatform) system; };
in

{
  # direnv: the tests evaluate a project's environment as the daemon does.
  packages = [
    pkgs.direnv
    pkgs.git
  ];

  languages = {
    nix.enable = true;
    # Node 26, as package.json's engines, at least pi-roam's minimum (its `engines`).
    # The packages, pi's included, come from npm through package-lock.json, whatever pi
    # version nixpkgs ships (README, "Versions").
    javascript = {
      enable = true;
      package = unstable.nodejs_26;
      npm = {
        enable = true;
        install.enable = true;
      };
    };
  };

  git-hooks.hooks = {
    actionlint.enable = true;
    biome.enable = true;
    check-added-large-files.enable = true;
    check-json.enable = true;
    check-merge-conflicts.enable = true;
    check-yaml.enable = true;
    # release-please derives every version and changelog entry from these.
    convco.enable = true;
    deadnix.enable = true;
    # CHANGELOG.md is written by release-please.
    end-of-file-fixer = {
      enable = true;
      excludes = [ "^CHANGELOG\\.md$" ];
    };
    nixfmt.enable = true;
    shellcheck.enable = true;
    shfmt.enable = true;
    statix.enable = true;
    trim-trailing-whitespace = {
      enable = true;
      excludes = [ "^CHANGELOG\\.md$" ];
    };
    typecheck = {
      enable = true;
      name = "typecheck";
      entry = "npm run check";
      files = "\\.ts$|^tsconfig\\.json$|^package(-lock)?\\.json$";
      pass_filenames = false;
    };
    # Offline and quick. The bridge gate talks to Claude Code, so it stays manual.
    vitest = {
      enable = true;
      name = "vitest";
      entry = "npm test";
      files = "\\.ts$|^package(-lock)?\\.json$";
      pass_filenames = false;
    };
  };

  enterTest = ''
    npm run check
    npm run build
    npm test
  '';
}
