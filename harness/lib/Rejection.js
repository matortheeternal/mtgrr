/**
 * A design that cannot be rendered faithfully, with the reason it was left out.
 */
export default class Rejection extends Error {
    constructor(reason) {
        super(reason);
        this.reason = reason;
    }
}
