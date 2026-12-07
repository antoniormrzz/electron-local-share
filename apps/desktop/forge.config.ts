import { rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerDMG } from '@electron-forge/maker-dmg';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { MakerZIP } from '@electron-forge/maker-zip';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { VitePlugin } from '@electron-forge/plugin-vite';

const desktopDirectory = path.dirname(fileURLToPath(import.meta.url));
const assetsDirectory = path.join(desktopDirectory, 'assets');
const description = 'Share files over the local network.';
const productDescription =
  'Browse a shared folder from a paired browser. The host controls uploads, file changes and text editing.';
const config: ForgeConfig = {
  packagerConfig: {
    appCategoryType: 'public.app-category.utilities',
    appBundleId: 'com.electron.givetronhome',
    appCopyright: 'Copyright (c) 2020 Antonio Ramirez',
    win32metadata: {
      CompanyName: 'Antonio Ramirez',
      FileDescription: 'Givetron local folder sharing',
      InternalName: 'Givetron',
      OriginalFilename: 'Givetron.exe',
      ProductName: 'Givetron',
    },
    asar: true,
    extraResource: [
      'resources/remote',
      'resources/image-previews',
      'resources/tray.png',
      process.platform === 'win32' ? 'resources/givetron-edit.exe' : 'resources/givetron-edit',
    ],
    icon: path.join(assetsDirectory, 'icon'),
    name: 'Givetron',
    osxSign: {
      identity: '-',
      identityValidation: false,
      optionsForFile: () => ({ hardenedRuntime: false }),
      preAutoEntitlements: false,
      preEmbedProvisioningProfile: false,
      continueOnError: false,
    },
  },
  makers: [
    new MakerZIP({}, ['win32']),
    new MakerDMG({ icon: path.join(assetsDirectory, 'icon.icns'), overwrite: true }, ['darwin']),
    new MakerDeb(
      {
        options: {
          name: 'givetron',
          bin: 'Givetron',
          productName: 'Givetron',
          genericName: 'Local File Sharing',
          categories: ['Network', 'Utility'],
          description,
          productDescription,
          // The Linux Electron binary links these libraries even on a headless system.
          depends: ['libasound2t64 | libasound2', 'libcups2t64 | libcups2', 'libudev1'],
          maintainer: 'Antonio Ramirez',
          homepage: 'https://givetron.netlify.app',
          icon: path.join(assetsDirectory, 'icon.png'),
        },
      },
      ['linux'],
    ),
    new MakerRpm(
      {
        options: {
          name: 'givetron',
          bin: 'Givetron',
          productName: 'Givetron',
          genericName: 'Local File Sharing',
          categories: ['Network', 'Utility'],
          description,
          productDescription,
          // Both release architectures use 64-bit ELF. Resolve the actual library provider.
          requires: ['libasound.so.2()(64bit)', 'libcups.so.2()(64bit)', 'libudev.so.1()(64bit)'],
          license: 'MIT',
          homepage: 'https://givetron.netlify.app',
          icon: path.join(assetsDirectory, 'icon.png'),
        },
      },
      ['linux'],
    ),
  ],
  hooks: {
    postMake: async (_config, results) => {
      for (const result of results) {
        if (result.platform !== 'darwin' || result.maker !== 'dmg') {
          continue;
        }

        result.artifacts = await Promise.all(
          result.artifacts.map(async (artifact) => {
            // Forge 8 puts DMGs in make/dmg/<arch>; keep the existing versioned output path.
            const destination = path.resolve(
              path.dirname(artifact),
              '..',
              '..',
              path.basename(artifact),
            );
            await rename(artifact, destination);
            return destination;
          }),
        );
      }
      return results;
    },
  },
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: 'src/main/index.ts',
          config: 'vite.main.config.mts',
        },
        {
          entry: 'src/preload/index.ts',
          config: 'vite.preload.config.mts',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.mts',
        },
      ],
    }),
  ],
};

export default config;
