import { run } from '../build/run';
import ConfigHelperInstance from '../build/classes/ConfigHelper';
import BuildHelper from '../build/classes/Builder/BuildHelper';
import { execSync } from 'child_process';
import path from 'path';

const mockArgs = [
    '--target=build',
    '--project=all',
    '--logLevel=1'
]

const mockProjects = {
    "@jotforminc/zenith": ".",
    "@jotforminc/mockProject": "src"
}

describe('BuildHelper tests', () => {
    test('Should throw error when a project is missing package.json', async () => {
        // simulate as if we are running `zenith --target=build --project=all`
        const oldArgs = [...process.argv];
        process.argv = process.argv.slice(0,2).concat(mockArgs);
        ConfigHelperInstance.projects = mockProjects;
        await expect(run()).rejects.toThrow();
        process.argv = [...oldArgs];
    })

    test('Should throw error if there is a circular dependency', async () => {
        const originalCwd = process.cwd();
        try {
            process.chdir('tests/__mocks__/mockRepo');
            expect(() => execSync(`pnpm zenith --target=build --project=all`, { cwd: path.join(process.cwd()), encoding: 'utf-8', stdio: 'pipe' })).toThrow();
        } finally {
            process.chdir(originalCwd);
        }
    })

    test('controlCyclicDependencies throws on explicit dummy cycle (pkg-a <-> pkg-b)', async () => {
        const helper = new BuildHelper('build', '1', false);
        try {
            helper.projects = new Map([
                ['pkg-a', new Set(['pkg-b'])],
                ['pkg-b', new Set(['pkg-a'])],
            ]);
            expect(() => helper.controlCyclicDependencies()).toThrow(/Cyclic dependency found between pkg-a <=> pkg-b/);
        } finally {
            await helper.pool.terminate(true);
        }
    })

    test('controlCyclicDependencies passes for acyclic dummy graph', async () => {
        const helper = new BuildHelper('build', '1', false);
        try {
            helper.projects = new Map([
                ['pkg-a', new Set(['pkg-b'])],
                ['pkg-b', new Set(['pkg-c'])],
                ['pkg-c', new Set()],
            ]);
            expect(() => helper.controlCyclicDependencies()).not.toThrow();
        } finally {
            await helper.pool.terminate(true);
        }
    })

    test('builder awaits async getCommandParameters on MISS and skips it on cache HIT', async () => {
        const helper = new BuildHelper('test:unit', '1', false);
        const origProjects = ConfigHelperInstance.projects;
        const origGetConfig = ConfigHelperInstance.getConfig;
        try {
            const getCommandParameters = jest.fn(async () => ['--findRelatedTests', 'src/index.ts', '--passWithNoTests']);
            ConfigHelperInstance.projects = { '@jotforminc/zenith': '.' };
            ConfigHelperInstance.getConfig = () => ({
                'test:unit': {
                    script: 'test',
                    outputs: ['stdout'],
                    constantDependencies: [],
                    getCommandParameters,
                },
            });

            const expectedHash = await helper.hasher.getHash(path.resolve('.'), 'test', false, undefined, [], []);
            helper.execute = jest.fn().mockResolvedValue({ output: 'ok', execTime: [0, 1000] });
            helper.buildResolver = jest.fn().mockResolvedValue(undefined);

            // Cache HIT: callback should NOT be called
            helper.anotherJob = jest.fn().mockResolvedValue({ result: true });
            await helper.builder('@jotforminc/zenith');
            expect(getCommandParameters).not.toHaveBeenCalled();

            // Cache MISS: async callback should be awaited and forwarded without altering hash
            helper.anotherJob = jest.fn().mockResolvedValue({ result: 'Cache not found' });
            await helper.builder('@jotforminc/zenith');

            expect(getCommandParameters).toHaveBeenCalledTimes(1);
            expect(getCommandParameters).toHaveBeenCalledWith(helper, '@jotforminc/zenith', '.');
            expect(helper.anotherJob).toHaveBeenCalledWith(
                expectedHash,
                '.',
                'stdout',
                'test',
                false,
                false,
            );
            expect(helper.execute).toHaveBeenCalledWith(
                expect.any(String),
                'test',
                expectedHash,
                '.',
                ['stdout'],
                '@jotforminc/zenith',
                undefined,
                false,
                ['--findRelatedTests', 'src/index.ts', '--passWithNoTests'],
            );
        } finally {
            ConfigHelperInstance.projects = origProjects;
            ConfigHelperInstance.getConfig = origGetConfig;
            await helper.pool.terminate(true);
        }
    })
})
