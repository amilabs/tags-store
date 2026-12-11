pipeline {
    agent { label "node12" }
    options { disableConcurrentBuilds() }
    environment { PUBLISH_REGISTRY = "https://npm.pkg.github.com" }
    stages {
        // The job's own SCM step checks out master with tags; no second checkout.
        stage("Publish") {
            steps {
                withCredentials([string(credentialsId: 'xereverex-github-access-token', variable: 'NPM_TOKEN')]) {
                    // Publish only a version the owner tagged (v<version>) that the
                    // registry does not hold yet; any other build publishes nothing.
                    sh '''
                        set -e
                        npmrc="$(mktemp)"
                        trap 'rm -f "$npmrc"' EXIT
                        printf '//npm.pkg.github.com/:_authToken=%s\\n' "$NPM_TOKEN" > "$npmrc"
                        name=$(node -p "require('./package.json').name")
                        v=$(node -p "require('./package.json').version")
                        if ! git rev-parse -q --verify "refs/tags/v$v" > /dev/null; then
                            echo "No tag v$v: nothing to publish."
                            exit 0
                        fi
                        if [ -n "$(npm view "$name@$v" version --registry "$PUBLISH_REGISTRY" --userconfig "$npmrc" 2> /dev/null)" ]; then
                            echo "$name@$v is already published."
                            exit 0
                        fi
                        npm publish --registry "$PUBLISH_REGISTRY" --userconfig "$npmrc"
                    '''
                }
            }
        }
    }
}
